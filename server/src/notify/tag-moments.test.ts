import { and, asc, eq, gte, isNull, ne } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import {
  alertRules,
  lessonTagHits,
  lessonTags,
  memberships,
  notificationQueue,
  notifications,
  users,
} from '../db/schema';
import { DEMO_LOGINS, seedDemo } from '../seed/seed';
import { deliverDue, quietHoursOf } from './engine';
import { momentsOf, queueTagMoments, weekListDay } from './tag-moments';

const ZONE = 'Europe/Minsk'; // UTC+3, no DST
const QUIET = quietHoursOf({});
const reader = { when: 'now' as const, timeZone: ZONE, quiet: QUIET };

describe('the moments of a tag rule (design.md 11)', () => {
  it('the list of the coming week: the last weekend start within the seven days before the lesson', () => {
    const weekend = [6, 0]; // Saturday and Sunday
    expect(weekListDay('2026-10-19', weekend)).toBe('2026-10-17'); // Monday: the Saturday before
    expect(weekListDay('2026-10-23', weekend)).toBe('2026-10-17'); // Friday: the same Saturday
    expect(weekListDay('2026-10-24', weekend)).toBe('2026-10-17'); // Saturday: a week before
    expect(weekListDay('2026-10-18', weekend)).toBe('2026-10-17'); // Sunday: the day before
    expect(weekListDay('2026-10-19', [5])).toBe('2026-10-16'); // a Friday weekend
    expect(weekListDay('2026-10-19', [])).toBeNull();
  });

  it('the evening before and N days before at 19:00, the week list at 09:00, out of the quiet hours; past ones never', () => {
    const now = new Date('2026-10-15T09:00:00Z'); // Thursday 12:00
    const at = (c: Parameters<typeof momentsOf>[0], due: string, fresh = false) =>
      momentsOf(c, { dueDate: due as never, fresh }, reader, [6, 0], now).map((m) => [
        m.moment,
        m.kind,
        m.at.toISOString(),
      ]);
    expect(at({ moments: ['evening', 'before', 'saturday'], daysBefore: 3 }, '2026-10-19')).toEqual([
      ['evening', 'tagsSoon', '2026-10-18T16:00:00.000Z'],
      ['before', 'tagsSoon', '2026-10-16T16:00:00.000Z'],
      ['saturday', 'tagsWeek', '2026-10-17T06:00:00.000Z'],
    ]);
    // a lesson tomorrow: this evening; three days before and the Saturday list are past
    expect(at({ moments: ['evening', 'before', 'saturday'], daysBefore: 3 }, '2026-10-16')).toEqual([
      ['evening', 'tagsSoon', '2026-10-15T16:00:00.000Z'],
    ]);
    // "when it first appears" only for a hit a run just found, at the rule's moment
    expect(at({ moments: ['new'], daysBefore: 3 }, '2026-10-19')).toEqual([]);
    expect(at({ moments: ['new'], daysBefore: 3 }, '2026-10-19', true)).toEqual([['new', 'tags', now.toISOString()]]);
    // quiet hours from 18:00 move the evening to their end
    const own = { ...reader, quiet: quietHoursOf({ quietHours: { on: true, from: '18:00', to: '20:00' } }) };
    expect(
      momentsOf(
        { moments: ['evening'], daysBefore: 3 },
        { dueDate: '2026-10-19' as never, fresh: false },
        own,
        [6, 0],
        now,
      )[0]!.at,
    ).toEqual(new Date('2026-10-18T17:00:00Z'));
  });
});

const db = testDb();
const NOW = new Date('2026-10-15T09:00:00Z'); // a Thursday, 12:00 at school

async function parent() {
  const [row] = await db
    .select({ id: users.id, familyId: memberships.familyId })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(eq(users.login, DEMO_LOGINS.parent));
  return row!;
}

/** A live hit of the parent's family two days ahead or later, and the parent's tag rule about that child, alone on */
async function setUp(condition: Record<string, unknown>) {
  const me = await parent();
  const [hit] = await db
    .select({
      id: lessonTagHits.id,
      studentId: lessonTagHits.studentId,
      tagId: lessonTagHits.tagId,
      dueDate: lessonTagHits.dueDate,
      tag: lessonTags.name,
    })
    .from(lessonTagHits)
    .innerJoin(lessonTags, eq(lessonTags.id, lessonTagHits.tagId))
    .where(
      and(
        eq(lessonTagHits.familyId, me.familyId),
        isNull(lessonTagHits.removedAt),
        eq(lessonTags.enabled, true),
        gte(lessonTagHits.dueDate, '2026-10-19'),
      ),
    )
    .orderBy(asc(lessonTagHits.dueDate))
    .limit(1);
  expect(hit).toBeDefined();
  const [rule] = await db
    .select({ id: alertRules.id })
    .from(alertRules)
    .where(
      and(
        eq(alertRules.userId, me.id),
        eq(alertRules.familyId, me.familyId),
        eq(alertRules.studentId, hit!.studentId),
        eq(alertRules.presetKey, 'tag.test-poem'),
      ),
    );
  await db
    .update(alertRules)
    .set({ condition: { tags: [hit!.tagId], ...condition }, enabled: true, when: 'now' })
    .where(eq(alertRules.id, rule!.id));
  // every other tag rule off, so what is queued is this one's
  await db
    .update(alertRules)
    .set({ enabled: false })
    .where(and(eq(alertRules.event, 'tag'), ne(alertRules.id, rule!.id)));
  return { me, hit: hit!, ruleId: rule!.id };
}

const day = (iso: string, hh: number) => new Date(`${iso}T${String(hh - 3).padStart(2, '0')}:00:00Z`); // Minsk

describe('tag reminders at work (design.md 11, 6.3)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    await db.delete(notificationQueue);
    await db.delete(notifications);
  });
  afterEach(settle);

  it('the evening before and N days before are queued for their time and come as one row about the lesson', async () => {
    const { me, hit } = await setUp({ moments: ['evening', 'before'], daysBefore: 2 });
    const mine = async () =>
      (await db.select().from(notificationQueue).where(eq(notificationQueue.userId, me.id))).filter((q) =>
        q.eventKey.startsWith(`tag:${hit.id}:`),
      );
    const queued = await queueTagMoments(db, [hit.studentId], NOW);
    expect(queued).toBeGreaterThanOrEqual(2);
    // the tick queues nothing twice
    expect(await queueTagMoments(db, [hit.studentId], NOW)).toBe(0);
    const before = new Date(new Date(`${hit.dueDate}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
    const evening = day(before, 19);
    const ours = await mine();
    expect(ours.map((q) => q.eventKey).sort()).toEqual([`tag:${hit.id}:before`, `tag:${hit.id}:evening`]);
    expect(ours.find((q) => q.eventKey.endsWith(':evening'))!.dueAt).toEqual(evening);

    // nothing before its time; then each moment on its own evening
    expect(await deliverDue(db, NOW)).toBe(0);
    await deliverDue(db, ours.find((q) => q.eventKey.endsWith(':before'))!.dueAt);
    await deliverDue(db, evening);
    const about = (await db.select().from(notifications).where(eq(notifications.userId, me.id))).filter((n) =>
      n.facts?.includes(`tag:${hit.id}`),
    );
    // the two moments of this lesson came on their own evenings
    expect(about).toHaveLength(2);
    const soon = about.find((n) => n.createdAt.getTime() === evening.getTime())!;
    expect(soon).toMatchObject({ title: 'notify.tagsSoon.title', body: 'notify.list', severity: 'info' });
    expect(soon.link).toMatch(new RegExp(`^/s/${hit.studentId}/schedule\\?day=\\d{4}-\\d{2}-\\d{2}$`));
    expect(String(soon.params!.list)).toContain(hit.tag);
    // a moment that has passed is not queued again
    await queueTagMoments(db, [hit.studentId], evening);
    expect(await mine()).toEqual([]);
  });

  it('a lesson that lost its tag before the moment: nothing comes about it', async () => {
    const { me, hit } = await setUp({ moments: ['evening'] });
    await queueTagMoments(db, [hit.studentId], NOW);
    await db.update(lessonTagHits).set({ removedAt: NOW }).where(eq(lessonTagHits.id, hit.id));
    await deliverDue(db, new Date(`${hit.dueDate}T00:00:00Z`));
    const rows = await db.select().from(notifications).where(eq(notifications.userId, me.id));
    expect(rows.filter((n) => n.facts?.includes(`tag:${hit.id}`))).toEqual([]);
    expect(await db.select().from(notificationQueue)).toEqual([]);
  });

  it('"when it first appears": only a hit a run found, once; a hit made by editing a tag is not new', async () => {
    const { me, hit } = await setUp({ moments: ['new'] });
    // the seed's hits count as seen
    expect(await queueTagMoments(db, [hit.studentId], NOW, { found: true })).toBe(0);
    await db.update(lessonTagHits).set({ notifiedAt: null, createdAt: NOW }).where(eq(lessonTagHits.id, hit.id));
    // the tick does not send "new"
    expect(await queueTagMoments(db, [hit.studentId], NOW)).toBe(0);
    expect(await queueTagMoments(db, [hit.studentId], NOW, { found: true })).toBe(1);
    await deliverDue(db, NOW);
    const [row] = await db.select().from(notifications).where(eq(notifications.userId, me.id));
    expect(row).toMatchObject({ title: 'notify.tags.title', facts: [`tag:${hit.id}`] });
    const [seen] = await db.select().from(lessonTagHits).where(eq(lessonTagHits.id, hit.id));
    expect(seen!.notifiedAt).toEqual(NOW);
    expect(await queueTagMoments(db, [hit.studentId], NOW, { found: true })).toBe(0);
  });

  it('a tag rule switched off or changed drops its moments ahead', async () => {
    const { hit, ruleId } = await setUp({ moments: ['evening'] });
    await queueTagMoments(db, [hit.studentId], NOW);
    expect(
      (await db.select().from(notificationQueue).where(eq(notificationQueue.ruleId, ruleId))).map((q) => q.eventKey),
    ).toContain(`tag:${hit.id}:evening`);
    await db.update(alertRules).set({ enabled: false }).where(eq(alertRules.id, ruleId));
    expect(await queueTagMoments(db, [hit.studentId], NOW)).toBe(0);
    await deliverDue(db, new Date(`${hit.dueDate}T00:00:00Z`));
    expect(await db.select().from(notifications)).toEqual([]);
  });
});
