import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { alertRules, memberships, notificationQueue, notifications, users } from '../db/schema';
import { DEMO_LOGINS, demoStudents, seedDemo } from '../seed/seed';
import { deliverDue } from './engine';
import { queueWeeklySummaries, weekSummary } from './summary';

const db = testDb();
const NOW = new Date('2026-10-15T09:00:00Z'); // a Thursday; the seed's week runs Monday to Sunday
const minsk = (iso: string, hh: number, mm = 0) =>
  new Date(`${iso}T${String(hh - 3).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`);
const SUNDAY = '2026-10-18';

async function member(login: string) {
  const [row] = await db
    .select({ userId: users.id, familyId: memberships.familyId, role: memberships.role })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(eq(users.login, login));
  return row!;
}

describe('the weekly summary (design.md 11)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    await db.delete(notificationQueue);
    await db.delete(notifications);
  });
  afterEach(settle);

  it('says what the week held: its days, the marks, the average against the week before, the absences', async () => {
    const me = await member(DEMO_LOGINS.parent);
    const kids = await demoStudents(db);
    const texts = await Promise.all(
      kids.map((k) => weekSummary(db, minsk(SUNDAY, 18, 5), { ...me, locale: 'en' }, k.id)),
    );
    const said = texts.filter((x) => x !== null);
    expect(said.length).toBeGreaterThan(0);
    for (const s of said) {
      expect(s).toMatchObject({ from: '2026-10-12', to: SUNDAY });
      expect(s.text).toMatch(/^12–18 Oct · /);
      expect(s.text).toMatch(/\d+ marks? · average \S+/);
    }
    // a week with nothing in it says nothing
    const empty = await weekSummary(db, minsk('2026-10-25', 18, 5), { ...me, locale: 'en' }, kids[0]!.id);
    expect(empty).toBeNull();
  });

  it('comes once at 18:00 on the last day of the week, to the parents who follow the child, and not the day after', async () => {
    const me = await member(DEMO_LOGINS.parent);
    const kid = await member(DEMO_LOGINS.student);
    expect(await queueWeeklySummaries(db, minsk(SUNDAY, 17, 55))).toBe(0);
    const queued = await queueWeeklySummaries(db, minsk(SUNDAY, 18, 5));
    expect(queued).toBeGreaterThan(0);
    // the tick asks again five minutes later: nothing twice
    expect(await queueWeeklySummaries(db, minsk(SUNDAY, 18, 10))).toBe(0);
    const rows = await db.select().from(notificationQueue);
    expect(rows.every((r) => r.kind === 'summary' && r.eventKey.endsWith(`:${r.studentId}:2026-10-12`))).toBe(true);
    expect(rows.every((r) => r.eventKey.startsWith(`summary:${r.familyId}:`))).toBe(true);
    // the student's own summary rule is off by default
    expect(rows.some((r) => r.userId === kid.userId)).toBe(false);

    expect(await deliverDue(db, minsk(SUNDAY, 18, 10))).toBe(queued);
    const mine = await db.select().from(notifications).where(eq(notifications.userId, me.userId));
    expect(mine.length).toBeGreaterThan(0);
    for (const n of mine) {
      expect(n).toMatchObject({ title: 'notify.summary.title', body: 'notify.list', severity: 'info' });
      expect(n.link).toBe(`/s/${n.studentId}/marks`);
      expect(String(n.params!.list)).toMatch(/·/);
    }
    // sent is sent: the evening's later ticks and Monday queue nothing more
    expect(await queueWeeklySummaries(db, minsk(SUNDAY, 21, 0))).toBe(0);
    expect(await queueWeeklySummaries(db, minsk('2026-10-19', 18, 5))).toBe(0);
  });

  it('a reader in quiet hours gets it when they end; a rule switched off gets nothing', async () => {
    const me = await member(DEMO_LOGINS.parent);
    await db
      .update(users)
      .set({ settings: { quietHours: { on: true, from: '17:00', to: '08:00' } } })
      .where(eq(users.id, me.userId));
    await queueWeeklySummaries(db, minsk(SUNDAY, 18, 5));
    const mine = await db.select().from(notificationQueue).where(eq(notificationQueue.userId, me.userId));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.dueAt.getTime() === minsk('2026-10-19', 8).getTime())).toBe(true);

    await db.delete(notificationQueue);
    const other = await member(DEMO_LOGINS.otherParent);
    await db
      .update(alertRules)
      .set({ enabled: false })
      .where(and(eq(alertRules.userId, other.userId), eq(alertRules.event, 'summary')));
    await queueWeeklySummaries(db, minsk(SUNDAY, 18, 5));
    const queued = await db.select().from(notificationQueue);
    expect(queued.some((r) => r.userId === other.userId)).toBe(false);
    expect(queued.some((r) => r.userId === me.userId)).toBe(true);
  });
});
