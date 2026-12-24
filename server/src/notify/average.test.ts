import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import {
  alertRules,
  markEvents,
  marks,
  memberships,
  notificationQueue,
  notifications,
  subjects,
  users,
} from '../db/schema';
import { DEMO_LOGINS, demoStudents, seedDemo } from '../seed/seed';
import { studentScale } from '../students/scale';
import { averageMoves, deliverDue, queueFound, ruleCheck } from './engine';

const db = testDb();
const NOW = new Date('2026-10-15T09:00:00Z'); // a Thursday, 12:00 at school; the seed's week starts on Monday 12 Oct
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);

/** The demo child on the 10-point scale */
async function by10Kid() {
  for (const kid of await demoStudents(db)) if ((await studentScale(db, kid.id))?.id === 'by-10') return kid;
  throw new Error('no demo child on by-10');
}

async function userOf(login: string) {
  const [row] = await db
    .select({ id: users.id, familyId: memberships.familyId })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(eq(users.login, login));
  return row!;
}

let serial = 0;
/** Marks of one subject on a day, each as a run would find it */
async function marksOn(studentId: string, subjectId: string, date: string, values: number[], at: Date) {
  const [subject] = await db.select().from(subjects).where(eq(subjects.id, subjectId));
  for (const v of values) {
    const [mark] = await db
      .insert(marks)
      .values({
        studentId,
        providerId: subject!.providerId,
        externalId: `avg-test-${serial++}`,
        date,
        subjectId,
        raw: String(v),
        kind: 'numeric',
        values: [v],
        firstSeenAt: at,
      })
      .returning();
    await db.insert(markEvents).values({ studentId, markId: mark!.id, kind: 'new', createdAt: at });
  }
}

/** The parent's average rule about this child, switched on with this condition */
async function averageRule(userId: string, studentId: string, condition: Record<string, unknown>) {
  await db
    .update(alertRules)
    .set({ enabled: true, condition })
    .where(and(eq(alertRules.userId, userId), eq(alertRules.studentId, studentId), eq(alertRules.event, 'average')));
}

describe('the average rule (design.md 11)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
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

  it('compares the instance with the one before, on the averages as shown, in the scale’s direction', async () => {
    const kid = await by10Kid();
    const scale = (await studentScale(db, kid.id))!;
    const period = {
      today: '2026-10-15',
      weekStart: 1,
      schoolYear: { from: '2026-09-01', to: '2027-05-31' },
      terms: [],
    };
    const facts = [
      { date: '2026-10-06', subjectId: 's', values: [8] },
      { date: '2026-10-13', subjectId: 's', values: [7] },
      { date: '2026-10-14', subjectId: 's', values: [7] },
    ];
    const down = { dir: 'down' as const, step: 0.5, period: 'week' as const, minMarks: 2 };
    expect(averageMoves(scale, down, period, facts, ['s'])).toEqual([
      { subjectId: 's', from: '2026-10-12', prev: 8, now: 7, worse: true },
    ]);
    // a rise is not a fall; too few marks this week is nothing; a step bigger than the move is nothing
    expect(averageMoves(scale, { ...down, dir: 'up' }, period, facts, ['s'])).toEqual([]);
    expect(averageMoves(scale, { ...down, minMarks: 3 }, period, facts, ['s'])).toEqual([]);
    expect(averageMoves(scale, { ...down, step: 1.5 }, period, facts, ['s'])).toEqual([]);
    expect(averageMoves(scale, { ...down, dir: 'any' }, period, facts, ['s'])).toHaveLength(1);
    // where 1 is best, a higher number is the fall
    const reversed = { ...scale, higherIsBetter: false };
    expect(averageMoves(reversed, down, period, facts, ['s'])).toEqual([]);
    expect(averageMoves(reversed, { ...down, dir: 'up' }, period, facts, ['s'])[0]).toMatchObject({ worse: false });
  });

  it('a fall found by a run comes once per subject and week, as a warning, and never again once sent', async () => {
    const kid = await by10Kid();
    const parent = await userOf(DEMO_LOGINS.parent);
    const [subject] = await db.select().from(subjects).where(eq(subjects.studentId, kid.id)).limit(1);
    await averageRule(parent.id, kid.id, { dir: 'down', step: 0.5, period: 'week', minMarks: 1 });
    await marksOn(kid.id, subject!.id, '2026-10-07', [10, 10, 10, 10, 10], later(5));
    await marksOn(kid.id, subject!.id, '2026-10-15', [1, 1, 1, 1, 1], later(5));

    await queueFound(db, [kid.id], later(10));
    const queued = await db
      .select()
      .from(notificationQueue)
      .where(and(eq(notificationQueue.userId, parent.id), eq(notificationQueue.kind, 'averages')));
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      eventKey: `average:${queued[0]!.ruleId}:week:${subject!.id}:2026-10-12:down`,
      severity: 'warning',
    });
    expect(queued[0]!.item).toMatchObject({ subject: subject!.name, decimals: '1' });
    expect(Number(queued[0]!.item.from)).toBeGreaterThan(Number(queued[0]!.item.to));

    // another low mark the same week: still one row
    await marksOn(kid.id, subject!.id, '2026-10-15', [2], later(20));
    await queueFound(db, [kid.id], later(25));
    expect(
      await db
        .select()
        .from(notificationQueue)
        .where(and(eq(notificationQueue.userId, parent.id), eq(notificationQueue.kind, 'averages'))),
    ).toHaveLength(1);

    await deliverDue(db, later(30));
    const [sent] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, parent.id), eq(notifications.title, 'notify.averages.title')));
    expect(sent).toMatchObject({ severity: 'warning', link: `/s/${kid.id}/subjects`, body: 'notify.list' });
    expect(sent!.facts).toContain(queued[0]!.eventKey);
    expect(String(sent!.params!.list)).toMatch(/ → /);

    // sent is sent: the rest of the week says nothing more about it
    await marksOn(kid.id, subject!.id, '2026-10-16', [1], later(60));
    await queueFound(db, [kid.id], later(65));
    expect(
      await db
        .select()
        .from(notificationQueue)
        .where(and(eq(notificationQueue.userId, parent.id), eq(notificationQueue.kind, 'averages'))),
    ).toHaveLength(0);
  });

  it('a rule for the other direction or another subject stays quiet', async () => {
    const kid = await by10Kid();
    const parent = await userOf(DEMO_LOGINS.parent);
    const [first, second] = await db.select().from(subjects).where(eq(subjects.studentId, kid.id)).limit(2);
    await averageRule(parent.id, kid.id, { dir: 'up', step: 0.5, period: 'week', minMarks: 1 });
    await marksOn(kid.id, first!.id, '2026-10-07', [10, 10, 10, 10, 10], later(5));
    await marksOn(kid.id, first!.id, '2026-10-15', [1, 1, 1, 1, 1], later(5));
    await queueFound(db, [kid.id], later(10));
    expect(await db.select().from(notificationQueue).where(eq(notificationQueue.kind, 'averages'))).toHaveLength(0);

    await db.delete(notificationQueue);
    await db
      .update(alertRules)
      .set({ condition: { dir: 'down', step: 0.5, period: 'week', minMarks: 1 }, scope: { subjects: [second!.id] } })
      .where(and(eq(alertRules.userId, parent.id), eq(alertRules.studentId, kid.id), eq(alertRules.event, 'average')));
    await marksOn(kid.id, first!.id, '2026-10-15', [1], later(20));
    await queueFound(db, [kid.id], later(25));
    expect(await db.select().from(notificationQueue).where(eq(notificationQueue.kind, 'averages'))).toHaveLength(0);
  });

  it('"Check on data" names the falls of the last two weeks, in the reader’s numbers', async () => {
    const kid = await by10Kid();
    const parent = await userOf(DEMO_LOGINS.parent);
    const [subject] = await db.select().from(subjects).where(eq(subjects.studentId, kid.id)).limit(1);
    await marksOn(kid.id, subject!.id, '2026-10-07', [10, 10, 10, 10, 10], later(5));
    await marksOn(kid.id, subject!.id, '2026-10-14', [1, 1, 1, 1, 1], later(5));
    const check = await ruleCheck(
      db,
      kid.id,
      { event: 'average', condition: { dir: 'down', step: 0.5, period: 'week', minMarks: 1 }, subjects: [] },
      NOW,
      parent.familyId,
      parent.id,
    );
    expect(check.count).toBeGreaterThan(0);
    expect(check.lines.some((l) => l.startsWith(`${subject!.name} `) && /\d[.,]\d → \d[.,]\d/.test(l))).toBe(true);
    // without the reader it cannot say whose week: nothing
    expect(
      await ruleCheck(
        db,
        kid.id,
        { event: 'average', condition: { dir: 'down', step: 0.5, period: 'week', minMarks: 1 }, subjects: [] },
        NOW,
      ),
    ).toEqual({ count: 0, lines: [] });
  });
});
