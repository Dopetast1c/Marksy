import { and, asc, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import {
  alertRules,
  homeworkItems,
  lessonOverrides,
  lessonPrep,
  lessons,
  memberships,
  notificationQueue,
  notifications,
  userStudentAccess,
  users,
} from '../db/schema';
import { DEMO_LOGINS, seedDemo } from '../seed/seed';
import { deliverDue } from './engine';
import { homeworkDigest, queueHomeworkDigests } from './homework';

const db = testDb();
const NOW = new Date('2026-10-15T09:00:00Z'); // a Thursday, 12:00 at school
const minsk = (iso: string, hh: number, mm = 0) =>
  new Date(`${iso}T${String(hh - 3).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`);
const THURSDAY = '2026-10-15';
const FRIDAY = '2026-10-16';

/** The demo student (their homework rule is on by default) and the child they are */
async function studentReader() {
  const [row] = await db
    .select({
      userId: users.id,
      familyId: memberships.familyId,
      role: memberships.role,
      studentId: userStudentAccess.studentId,
    })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .innerJoin(userStudentAccess, eq(userStudentAccess.userId, users.id))
    .where(eq(users.login, DEMO_LOGINS.student));
  return row!;
}

async function fridayLessons(studentId: string) {
  return db
    .select()
    .from(lessons)
    .where(and(eq(lessons.studentId, studentId), eq(lessons.date, FRIDAY), isNull(lessons.removedAt)))
    .orderBy(asc(lessons.slot));
}

describe('the homework digest (design.md 11, 6.5)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    await db.delete(notificationQueue);
    await db.delete(notifications);
  });
  afterEach(settle);

  it('lists tomorrow’s lessons with their homework, the family’s own too, and what is not marked ready', async () => {
    const me = await studentReader();
    const day = await fridayLessons(me.studentId);
    expect(day.length).toBeGreaterThan(1);
    const [first, second] = day;
    await db.update(lessons).set({ homework: 'Exercise 125' }).where(eq(lessons.id, first!.id));
    await db.insert(homeworkItems).values({
      studentId: me.studentId,
      subjectId: second!.subjectId,
      lessonId: second!.id,
      title: 'Bring a globe',
      source: 'manual',
      createdBy: me.userId,
    });
    await db
      .insert(lessonPrep)
      .values({ studentId: me.studentId, lessonId: first!.id, doneAt: NOW, doneBy: me.userId });

    const digest = await homeworkDigest(db, minsk(THURSDAY, 19, 5), { ...me, locale: 'en' }, me.studentId);
    expect(digest).toMatchObject({ date: FRIDAY });
    expect(digest!.text).toContain(`${first!.subjectName}: Exercise 125`);
    // the family's own homework after the diary's, on the same line
    expect(digest!.text).toMatch(new RegExp(`${second!.subjectName}: [^·]*Bring a globe`));
    // the first lesson is ready; the second is not
    expect(digest!.text).toMatch(/not marked ready: /);
    expect(digest!.text.split('not marked ready: ')[1]).toContain(second!.subjectName);
    expect(digest!.text.split('not marked ready: ')[1]).not.toContain(`${first!.subjectName},`);

    // a lesson the family marked as not taking place is left out
    await db
      .insert(lessonOverrides)
      .values({ studentId: me.studentId, lessonId: second!.id, cancelled: true, setBy: me.userId, setAt: NOW });
    const without = await homeworkDigest(db, minsk(THURSDAY, 19, 5), { ...me, locale: 'en' }, me.studentId);
    if (!day.slice(2).some((l) => l.subjectId === second!.subjectId))
      expect(without!.text).not.toContain('Bring a globe');
  });

  it('comes once at the rule’s time the evening before a school day, opening that day, and not before', async () => {
    const me = await studentReader();
    expect(await queueHomeworkDigests(db, minsk(THURSDAY, 18, 55))).toBe(0);
    const queued = await queueHomeworkDigests(db, minsk(THURSDAY, 19, 5));
    expect(queued).toBeGreaterThan(0);
    expect(await queueHomeworkDigests(db, minsk(THURSDAY, 19, 10))).toBe(0);
    const rows = await db.select().from(notificationQueue).where(eq(notificationQueue.userId, me.userId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'homework', eventKey: `homework:${rows[0]!.ruleId}:${FRIDAY}` });

    expect(await deliverDue(db, minsk(THURSDAY, 19, 10))).toBeGreaterThan(0);
    const [sent] = await db.select().from(notifications).where(eq(notifications.userId, me.userId));
    expect(sent).toMatchObject({
      title: 'notify.homework.title',
      body: 'notify.list',
      link: `/s/${me.studentId}/schedule?day=${FRIDAY}`,
    });
    // sent is sent
    expect(await queueHomeworkDigests(db, minsk(THURSDAY, 21, 0))).toBe(0);
  });

  it('nothing before a day without lessons, inside quiet hours, or with the rule off; a rule’s own time counts', async () => {
    const me = await studentReader();
    const mine = async () =>
      (await db.select().from(notificationQueue).where(eq(notificationQueue.userId, me.userId))).length;
    // Saturday evening: Sunday has no lessons
    expect(await queueHomeworkDigests(db, minsk('2026-10-17', 19, 5))).toBe(0);
    // quiet from 18:00: by morning the list would be about today
    await db
      .update(users)
      .set({ settings: { quietHours: { on: true, from: '18:00', to: '08:00' } } })
      .where(eq(users.id, me.userId));
    await queueHomeworkDigests(db, minsk(THURSDAY, 19, 5));
    expect(await mine()).toBe(0);
    await db.update(users).set({ settings: {} }).where(eq(users.id, me.userId));
    // the rule says 20:30
    await db
      .update(alertRules)
      .set({ condition: { time: '20:30' } })
      .where(and(eq(alertRules.userId, me.userId), eq(alertRules.event, 'homework')));
    await queueHomeworkDigests(db, minsk(THURSDAY, 20, 0));
    expect(await mine()).toBe(0);
    await queueHomeworkDigests(db, minsk(THURSDAY, 20, 35));
    expect(await mine()).toBe(1);
    await db.delete(notificationQueue);
    // switched off: nothing
    await db
      .update(alertRules)
      .set({ enabled: false })
      .where(and(eq(alertRules.userId, me.userId), eq(alertRules.event, 'homework')));
    await queueHomeworkDigests(db, minsk(THURSDAY, 20, 40));
    expect(await db.select().from(notificationQueue).where(eq(notificationQueue.userId, me.userId))).toHaveLength(0);
  });
});
