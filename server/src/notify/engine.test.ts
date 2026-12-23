import { and, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import {
  alertRules,
  attendance,
  behaviourEvents,
  markEvents,
  marks,
  memberships,
  notificationQueue,
  notifications,
  subjects,
  userStudentAccess,
  users,
} from '../db/schema';
import { DEMO_LOGINS, demoStudents, seedDemo } from '../seed/seed';
import { studentScale } from '../students/scale';
import { deliverDue, dueAt, messageOf, queueFound, quietHoursOf } from './engine';

/** The demo child on the 10-point scale: a 3 is a low mark there (the other child's scale may differ) */
async function by10Kid() {
  for (const kid of await demoStudents(db)) if ((await studentScale(db, kid.id))?.id === 'by-10') return [kid];
  throw new Error('no demo child on by-10');
}

const ZONE = 'Europe/Minsk'; // UTC+3, no DST
const QUIET = quietHoursOf({});

describe('when a hit is delivered (design.md 11)', () => {
  it('"now" at once, "evening" at 19:00 or at once after it', () => {
    const noon = new Date('2026-10-15T09:00:00Z'); // 12:00 in Minsk
    expect(dueAt('now', noon, ZONE, QUIET)).toEqual(noon);
    expect(dueAt('evening', noon, ZONE, QUIET)).toEqual(new Date('2026-10-15T16:00:00Z'));
    const late = new Date('2026-10-15T17:30:00Z'); // 20:30
    expect(dueAt('evening', late, ZONE, QUIET)).toEqual(late);
  });

  it('out of the quiet hours: 22:00 to 07:00 by default, the user’s own when set', () => {
    // 23:10 → 07:00 the next morning; 03:00 → 07:00 the same morning
    expect(dueAt('now', new Date('2026-10-15T20:10:00Z'), ZONE, QUIET)).toEqual(new Date('2026-10-16T04:00:00Z'));
    expect(dueAt('now', new Date('2026-10-16T00:00:00Z'), ZONE, QUIET)).toEqual(new Date('2026-10-16T04:00:00Z'));
    const own = quietHoursOf({ quietHours: { on: true, from: '18:00', to: '20:00' } });
    expect(dueAt('evening', new Date('2026-10-15T09:00:00Z'), ZONE, own)).toEqual(new Date('2026-10-15T17:00:00Z'));
    const off = quietHoursOf({ quietHours: { on: false } });
    expect(dueAt('now', new Date('2026-10-15T20:10:00Z'), ZONE, off)).toEqual(new Date('2026-10-15T20:10:00Z'));
  });

  it('a message: the count, the diary’s own words, and "and N more" past eight lines', () => {
    const one = messageOf('marks', 'kid', [{ subject: 'Algebra', mark: '9' }]);
    expect(one).toEqual({
      title: 'notify.marks.title',
      body: 'notify.list',
      params: { count: 1, list: 'Algebra 9' },
      link: '/s/kid/marks',
    });
    const many = messageOf(
      'changes',
      'kid',
      Array.from({ length: 10 }, (_, i) => ({ subject: `S${i}`, from: '7', to: '—' })),
    );
    expect(many.body).toBe('notify.list.more');
    expect(many.params).toMatchObject({ count: 10, more: 2 });
    expect(many.link).toBe('/s/kid/events');
    expect(messageOf('absences', 'kid', [{ subject: '', date: '2026-10-15' }]).body).toBeNull();
  });
});

const db = testDb();
const NOW = new Date('2026-10-15T09:00:00Z'); // a Thursday, 12:00 at school
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);

async function userOf(login: string) {
  const [row] = await db
    .select({ id: users.id, familyId: memberships.familyId })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(eq(users.login, login));
  return row!;
}

/** A mark the next run finds, dated today */
async function newMark(studentId: string, raw: string, values: number[], at: Date) {
  const [subject] = await db.select().from(subjects).where(eq(subjects.studentId, studentId)).limit(1);
  const [mark] = await db
    .insert(marks)
    .values({
      studentId,
      providerId: subject!.providerId,
      externalId: `test-${raw}-${at.getTime()}`,
      date: '2026-10-15',
      subjectId: subject!.id,
      raw,
      kind: 'numeric',
      values,
      firstSeenAt: at,
    })
    .returning();
  await db.insert(markEvents).values({ studentId, markId: mark!.id, kind: 'new', createdAt: at });
  return { mark: mark!, subject: subject! };
}

describe('the rules at work after a run (design.md 11)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    // what the seed itself left: looked at, nothing waiting, an empty inbox
    const kids = await demoStudents(db);
    await queueFound(
      db,
      kids.map((k) => k.id),
      NOW,
    );
    await db.delete(notificationQueue);
    await db.delete(notifications);
  });
  afterEach(settle);

  it('a low mark reaches the parent at once and the child by its own rule; each fact once', async () => {
    const [kid] = await by10Kid();
    const parent = await userOf(DEMO_LOGINS.parent);
    const { subject, mark: three } = await newMark(kid!.id, '3', [3], later(5));
    await newMark(kid!.id, '8', [8], later(5));

    expect(await queueFound(db, [kid!.id], later(10))).toBeGreaterThan(0);
    // a second look finds nothing new
    expect(await queueFound(db, [kid!.id], later(11))).toBe(0);
    expect(await deliverDue(db, later(10))).toBeGreaterThan(0);

    const rows = await db.select().from(notifications).where(eq(notifications.userId, parent.id));
    const low = rows.find((r) => r.title === 'notify.marks.title');
    // the parent's default: only the mark worse than the first threshold, at once, as a warning
    expect(low).toMatchObject({
      studentId: kid!.id,
      familyId: parent.familyId,
      severity: 'warning',
      body: 'notify.list',
      params: { count: 1, list: `${subject.name} 3` },
      link: `/s/${kid!.id}/marks`,
      // the facts it is about, for "came in" on Attention
      facts: [`mark:${three.id}`],
    });
    expect(await db.select().from(markEvents).where(isNull(markEvents.notifiedAt))).toEqual([]);
  });

  it('a rule limited to some subjects says nothing about the others', async () => {
    const [kid] = await by10Kid();
    const parent = await userOf(DEMO_LOGINS.parent);
    const all = await db.select().from(subjects).where(eq(subjects.studentId, kid!.id));
    const { subject } = await newMark(kid!.id, '2', [2], later(5));
    const other = all.find((s) => s.id !== subject.id)!;
    await db
      .update(alertRules)
      .set({ scope: { students: kid!.id, subjects: [other.id] } })
      .where(and(eq(alertRules.userId, parent.id), eq(alertRules.studentId, kid!.id)));
    await queueFound(db, [kid!.id], later(10));
    expect(await db.select().from(notificationQueue).where(eq(notificationQueue.userId, parent.id))).toEqual([]);
  });

  it('an absence; nothing for a fact found too long after its date, or for someone who no longer sees the child', async () => {
    const [kid] = await by10Kid();
    const parent = await userOf(DEMO_LOGINS.parent);
    const [subject] = await db.select().from(subjects).where(eq(subjects.studentId, kid!.id)).limit(1);
    const absence = {
      studentId: kid!.id,
      providerId: subject!.providerId,
      subjectId: subject!.id,
      status: 'absent' as const,
      source: 'separate' as const,
      firstSeenAt: later(5),
    };
    await db.insert(attendance).values([
      { ...absence, externalId: 'test-today', date: '2026-10-15' },
      // a lesson three weeks back that a re-read brought: looked at, never sent
      { ...absence, externalId: 'test-old', date: '2026-09-24' },
    ]);
    await queueFound(db, [kid!.id], later(10));
    await deliverDue(db, later(10));
    const [row] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, parent.id), eq(notifications.title, 'notify.absences.title')));
    expect(row?.params).toMatchObject({ count: 1, list: subject!.name });

    // the parent loses the child while an evening hit waits: it is dropped, not delivered
    await db.delete(notifications);
    await db
      .update(alertRules)
      .set({ when: 'evening' })
      .where(and(eq(alertRules.userId, parent.id), eq(alertRules.event, 'absence')));
    await db
      .insert(attendance)
      .values({ ...absence, externalId: 'test-later', date: '2026-10-15', firstSeenAt: later(20) });
    await queueFound(db, [kid!.id], later(30));
    await db
      .delete(userStudentAccess)
      .where(and(eq(userStudentAccess.userId, parent.id), eq(userStudentAccess.studentId, kid!.id)));
    await deliverDue(db, new Date('2026-10-15T16:00:00Z'));
    expect(await db.select().from(notifications).where(eq(notifications.userId, parent.id))).toEqual([]);
    expect(await db.select().from(notificationQueue)).toEqual([]);
  });

  it('a rule switched off while its hit waits sends nothing; two deliveries at once write one row', async () => {
    const [kid] = await by10Kid();
    const parent = await userOf(DEMO_LOGINS.parent);
    await db
      .update(alertRules)
      .set({ when: 'evening' })
      .where(and(eq(alertRules.userId, parent.id), eq(alertRules.studentId, kid!.id)));
    await newMark(kid!.id, '2', [2], later(5));
    await queueFound(db, [kid!.id], later(10));
    const waiting = await db.select().from(notificationQueue).where(eq(notificationQueue.userId, parent.id));
    expect(waiting.length).toBeGreaterThan(0);
    await db.update(alertRules).set({ enabled: false }).where(eq(alertRules.id, waiting[0]!.ruleId!));
    await deliverDue(db, new Date('2026-10-15T16:00:00Z'));
    const off = await db.select().from(notifications).where(eq(notifications.ruleId, waiting[0]!.ruleId!));
    expect(off).toEqual([]);

    // the end of a run and the tick at the same moment
    await db.delete(notifications);
    await db
      .update(alertRules)
      .set({ when: 'now', enabled: true })
      .where(and(eq(alertRules.userId, parent.id), eq(alertRules.studentId, kid!.id)));
    await newMark(kid!.id, '1', [1], later(40));
    await queueFound(db, [kid!.id], later(45));
    const at = later(45);
    await Promise.all([deliverDue(db, at), deliverDue(db, at)]);
    const rows = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, parent.id), eq(notifications.title, 'notify.marks.title')));
    expect(rows).toHaveLength(1);
  });

  it('only the teacher’s comments on lessons, never other behaviour records', async () => {
    const [kid] = await by10Kid();
    const parent = await userOf(DEMO_LOGINS.parent);
    await db.insert(alertRules).values({
      userId: parent.id,
      familyId: parent.familyId,
      studentId: kid!.id,
      event: 'comment',
      scope: { students: kid!.id, subjects: [] },
    });
    const [subject] = await db.select().from(subjects).where(eq(subjects.studentId, kid!.id)).limit(1);
    const event = {
      studentId: kid!.id,
      providerId: subject!.providerId,
      subjectId: subject!.id,
      date: '2026-10-15',
      polarity: 'neutral' as const,
      firstSeenAt: later(5),
    };
    await db.insert(behaviourEvents).values([
      { ...event, externalId: 'test-comment', category: 'lesson_comment', comment: 'Read chapter two' },
      { ...event, externalId: 'test-merit', category: 'merit', comment: 'Helped a classmate' },
    ]);
    await queueFound(db, [kid!.id], later(10));
    const items = (await db.select().from(notificationQueue).where(eq(notificationQueue.kind, 'comments'))).map(
      (r) => r.item.text,
    );
    expect(items).toContain('Read chapter two');
    expect(items).not.toContain('Helped a classmate');
  });
});
