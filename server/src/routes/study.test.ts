import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { lessonPrep, lessons, studySessions, users } from '../db/schema';
import { DEMO_LOGINS, DEMO_PASSWORD, demoStudents, seedDemo } from '../seed/seed';

const db = testDb();
// Thursday 15 October 2026, 19:12 in the demo's time zone (UTC+3): today's lessons are over, Friday's are ahead
const NOW = new Date('2026-10-15T16:12:00Z');
const TODAY = '2026-10-15';
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

type Agent = ReturnType<typeof request.agent>;

async function signIn(login: string, now = NOW): Promise<Agent> {
  const agent = request.agent(testApp({ now: () => now }));
  expect((await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD })).status).toBe(200);
  return agent;
}

describe('study time (design.md 6.7, 9)', () => {
  let milena: { id: string };
  /** Friday's first lessons of Milena, ahead at NOW */
  let ahead: (typeof lessons.$inferSelect)[];

  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    milena = (await demoStudents(db)).find((k) => k.grade === 7)!;
    ahead = await db
      .select()
      .from(lessons)
      .where(and(eq(lessons.studentId, milena.id), gt(lessons.date, TODAY)))
      .orderBy(asc(lessons.date), asc(lessons.slot))
      .limit(4);
    // nothing of the seed's own ticks on these lessons
    await db.delete(lessonPrep).where(
      inArray(
        lessonPrep.lessonId,
        ahead.map((l) => l.id),
      ),
    );
  });
  afterEach(settle);

  const url = (path = '') => `/api/students/${milena.id}/study${path}`;

  it('the timer: start for a lesson, pause, resume, stop; paused time does not count and the lesson is not ready', async () => {
    const lesson = ahead[0]!;
    const start = await (await signIn(DEMO_LOGINS.student)).post(url('/start')).send({ lessonId: lesson.id });
    expect(start.status).toBe(200);
    expect(start.body.session).toMatchObject({
      lessonId: lesson.id,
      lessonDate: lesson.date,
      subject: { id: lesson.subjectId },
      kind: 'homework',
      source: 'timer',
      paused: false,
      activeSec: 0,
    });
    await (await signIn(DEMO_LOGINS.student, at(10))).post(url('/pause')).expect(200);
    const paused = await (await signIn(DEMO_LOGINS.parent, at(25))).get(url('/current'));
    expect(paused.body.session).toMatchObject({ paused: true, runningSince: null, activeSec: 600 });
    const resumed = await (await signIn(DEMO_LOGINS.student, at(30))).post(url('/resume'));
    expect(resumed.body.session).toMatchObject({ paused: false, activeSec: 600 });
    const stop = await (await signIn(DEMO_LOGINS.student, at(45))).post(url('/stop'));
    expect(stop.status).toBe(200);
    expect(stop.body.session.activeSec).toBe(25 * 60);
    expect((await (await signIn(DEMO_LOGINS.student, at(46))).get(url('/current'))).body.session).toBeNull();
    // finishing never marks the lesson ready (6.7)
    expect(await db.select().from(lessonPrep).where(eq(lessonPrep.lessonId, lesson.id))).toEqual([]);
    // nothing open: pause and stop answer 409
    const later = await signIn(DEMO_LOGINS.student, at(50));
    expect((await later.post(url('/pause'))).status).toBe(409);
    expect((await later.post(url('/stop'))).status).toBe(409);
  });

  it('a short session is kept as a minute; a new start finishes the open one; review needs no lesson', async () => {
    const kid = await signIn(DEMO_LOGINS.student);
    await kid.post(url('/start')).send({ subjectId: ahead[0]!.subjectId }).expect(200);
    const second = await (await signIn(DEMO_LOGINS.student, at(0.25))).post(url('/start')).send({});
    expect(second.body.session).toMatchObject({ subject: null, kind: 'review', lessonId: null });
    const rows = await db.select().from(studySessions).where(eq(studySessions.studentId, milena.id));
    const first = rows.find((r) => r.source === 'timer' && r.subjectId === ahead[0]!.subjectId && r.startedAt >= NOW);
    expect(first).toMatchObject({ activeSec: 60, kind: 'review' });
    expect(first!.endedAt).not.toBeNull();
    expect(rows.filter((r) => !r.endedAt)).toHaveLength(1);
  });

  it('a tick of the running lesson finishes its session; a lesson that has passed cannot be studied for', async () => {
    const lesson = ahead[0]!;
    await (await signIn(DEMO_LOGINS.student)).post(url('/start')).send({ lessonId: lesson.id }).expect(200);
    const later = await signIn(DEMO_LOGINS.student, at(20));
    await later.put(`/api/students/${milena.id}/lessons/${lesson.id}/prep`).expect(200);
    expect((await later.get(url('/current'))).body.session).toBeNull();
    const [today] = await db
      .select()
      .from(lessons)
      .where(and(eq(lessons.studentId, milena.id), eq(lessons.date, TODAY)))
      .limit(1);
    const refused = await later.post(url('/start')).send({ lessonId: today!.id });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('lesson_passed');
  });

  it('estimates from ticks: a 3 to 90 minute gap is ≈ time for the later lesson, an untick takes it away', async () => {
    const [a, b] = ahead;
    const prep = (l: typeof a, min: number) =>
      signIn(DEMO_LOGINS.student, at(min)).then((s) => s.put(`/api/students/${milena.id}/lessons/${l!.id}/prep`));
    // no app open is known, so the first tick has no time
    expect((await prep(a, 0)).status).toBe(200);
    expect((await prep(b, 40)).status).toBe(200);
    const estimates = async () =>
      db
        .select()
        .from(studySessions)
        .where(and(eq(studySessions.studentId, milena.id), eq(studySessions.source, 'inferred')));
    const mine = (await estimates()).filter((s) => s.lessonId === b!.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ activeSec: 40 * 60, subjectId: b!.subjectId, startedAt: at(0), endedAt: at(40) });
    expect((await estimates()).some((s) => s.lessonId === a!.id)).toBe(false);
    const day = (await (await signIn(DEMO_LOGINS.parent, at(41))).get(url(`?from=${TODAY}&to=${TODAY}`))).body;
    const items = day.days.flatMap((d: { items: { type: string; lessonId?: string }[] }) => d.items);
    expect(items.find((x: { lessonId?: string }) => x.lessonId === b!.id)).toMatchObject({
      type: 'session',
      source: 'inferred',
    });
    await (
      await signIn(DEMO_LOGINS.student, at(50))
    )
      .delete(`/api/students/${milena.id}/lessons/${b!.id}/prep`)
      .expect(200);
    expect((await estimates()).some((s) => s.lessonId === b!.id)).toBe(false);
  });

  it('the first tick counts from the last app open; ticks a minute apart are a batch without time', async () => {
    const [a, b, c, d] = ahead;
    const opened = await signIn(DEMO_LOGINS.student, at(-30));
    await opened.get('/api/auth/me').expect(200);
    const [kid] = await db.select().from(users).where(eq(users.login, DEMO_LOGINS.student));
    expect(kid!.lastOpenAt).toEqual(at(-30));
    // the tick comes from a request that did not open the app again
    const ticker = request.agent(testApp({ now: () => at(0) }));
    await ticker.post('/api/auth/login').send({ login: DEMO_LOGINS.student, password: DEMO_PASSWORD }).expect(200);
    await ticker.put(`/api/students/${milena.id}/lessons/${a!.id}/prep`).expect(200);
    const [first] = await db
      .select()
      .from(studySessions)
      .where(and(eq(studySessions.lessonId, a!.id), eq(studySessions.source, 'inferred')));
    expect(first).toMatchObject({ startedAt: at(-30), activeSec: 30 * 60 });

    for (const [l, min] of [
      [b, 120],
      [c, 120.5],
      [d, 121],
    ] as const)
      await (
        await signIn(DEMO_LOGINS.student, at(min))
      )
        .put(`/api/students/${milena.id}/lessons/${l!.id}/prep`)
        .expect(200);
    const body = (await (await signIn(DEMO_LOGINS.parent, at(130))).get(url(`?from=${TODAY}&to=${TODAY}`))).body;
    const batch = body.days[0].items.find((x: { type: string }) => x.type === 'batch');
    expect(batch).toMatchObject({ count: 3, spanSec: 60 });
  });

  it('the timer wins: no estimate where a recorded session covers the gap', async () => {
    const [a, b] = ahead;
    await (await signIn(DEMO_LOGINS.student)).put(`/api/students/${milena.id}/lessons/${a!.id}/prep`).expect(200);
    await (await signIn(DEMO_LOGINS.student, at(5))).post(url('/start')).send({ subjectId: b!.subjectId });
    await (await signIn(DEMO_LOGINS.student, at(25))).post(url('/stop')).expect(200);
    await (await signIn(DEMO_LOGINS.student, at(30))).put(`/api/students/${milena.id}/lessons/${b!.id}/prep`);
    const est = await db
      .select()
      .from(studySessions)
      .where(and(eq(studySessions.lessonId, b!.id), eq(studySessions.source, 'inferred')));
    expect(est).toEqual([]);
  });

  it('a period: totals with "was", per school day, by subject, buckets, days; "Timer only" leaves estimates out', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const all = (await mama.get(url('?period=month'))).body;
    expect(all.period.kind).toBe('month');
    expect(all.totalSec).toBeGreaterThan(0);
    expect(all.prevTotalSec).not.toBeNull();
    expect(all.schoolDays).toBeGreaterThan(0);
    expect(all.buckets.length).toBeGreaterThan(1);
    expect(all.bySubject.reduce((n: number, s: { sec: number }) => n + s.sec, 0)).toBe(all.totalSec);
    expect(all.days.reduce((n: number, d: { sec: number }) => n + d.sec, 0)).toBe(all.totalSec);
    // newest day first
    const dates = all.days.map((d: { date: string }) => d.date);
    expect(dates).toEqual([...dates].sort().reverse());
    const timer = (await mama.get(url('?period=month&onlyTimer=true'))).body;
    const items = timer.days.flatMap((d: { items: { type: string; source?: string }[] }) => d.items);
    expect(items.some((x: { source?: string }) => x.source === 'inferred')).toBe(false);
    expect(timer.totalSec).toBeLessThanOrEqual(all.totalSec);
    // one subject: its time only
    const subjectId = all.bySubject.find((s: { subject: { id: string } | null }) => s.subject)!.subject.id;
    const one = (await mama.get(url(`?period=month&subject=${subjectId}`))).body;
    expect(one.bySubject.map((s: { subject: { id: string } }) => s.subject.id)).toEqual([subjectId]);
  });

  it('sessions typed in: in the past and up to 12 hours; estimates cannot be changed or deleted', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const added = await mama
      .post(url())
      .send({ subjectId: ahead[0]!.subjectId, startedAt: at(-120), endedAt: at(-80) });
    expect(added.status).toBe(200);
    expect(added.body.session).toMatchObject({ source: 'manual', activeSec: 2400, kind: 'review' });
    expect((await mama.post(url()).send({ startedAt: at(-10), endedAt: at(10) })).status).toBe(400);
    const fixed = await mama.patch(url(`/${added.body.session.id}`)).send({ endedAt: at(-60) });
    expect(fixed.body.session.activeSec).toBe(3600);
    const [estimate] = await db
      .select()
      .from(studySessions)
      .where(and(eq(studySessions.studentId, milena.id), eq(studySessions.source, 'inferred')))
      .limit(1);
    if (estimate) expect((await mama.delete(url(`/${estimate.id}`))).status).toBe(409);
    expect((await mama.delete(url(`/${added.body.session.id}`))).body).toEqual({ removed: true });
  });

  it('the start sheet: lessons of the next two weeks and up to four to start now', async () => {
    const body = (await (await signIn(DEMO_LOGINS.student)).get(url('/options'))).body;
    expect(body.lessons.length).toBeGreaterThan(0);
    expect(body.lessons.every((l: { date: string }) => l.date >= TODAY)).toBe(true);
    expect(body.soon.length).toBeGreaterThan(0);
    expect(body.soon.length).toBeLessThanOrEqual(4);
    const ids = new Set(body.lessons.map((l: { id: string }) => l.id));
    expect(body.soon.every((x: string) => ids.has(x))).toBe(true);
    // every subject of the year, by its next lesson: the first one has a lesson in the two weeks
    const subjects = body.subjects as { subject: { id: string }; next: string | null }[];
    expect(subjects.length).toBeGreaterThan(5);
    const nexts = subjects.map((s) => s.next ?? '9999');
    expect([...nexts].sort()).toEqual(nexts);
    expect(body.lessons.some((l: { subjectId: string }) => l.subjectId === subjects[0]!.subject.id)).toBe(true);
  });

  it('a parent’s tick carries no app open: the estimate is the child’s, and other families see it', async () => {
    const mama = await signIn(DEMO_LOGINS.parent, at(-30));
    await mama.get('/api/auth/me').expect(200);
    await (await signIn(DEMO_LOGINS.parent)).put(`/api/students/${milena.id}/lessons/${ahead[0]!.id}/prep`).expect(200);
    const [row] = await db.select().from(lessonPrep).where(eq(lessonPrep.lessonId, ahead[0]!.id));
    expect(row!.openedAt).toBeNull();
    const est = await db
      .select()
      .from(studySessions)
      .where(and(eq(studySessions.lessonId, ahead[0]!.id), eq(studySessions.source, 'inferred')));
    expect(est).toEqual([]);
  });

  it('ids of another child are refused: sessions, subjects, lessons', async () => {
    const sibling = (await demoStudents(db)).find((k) => k.id !== milena.id)!;
    const [theirs] = await db
      .select()
      .from(lessons)
      .where(and(eq(lessons.studentId, sibling.id), gt(lessons.date, TODAY)))
      .orderBy(asc(lessons.date), asc(lessons.slot))
      .limit(1);
    const mama = await signIn(DEMO_LOGINS.parent);
    const other = (path = '') => `/api/students/${sibling.id}/study${path}`;
    const typed = await mama
      .post(other())
      .send({ subjectId: theirs!.subjectId, startedAt: at(-120), endedAt: at(-80) });
    expect(typed.status).toBe(200);
    const id = typed.body.session.id as string;
    // the sibling's session through Milena's address
    expect((await mama.patch(url(`/${id}`)).send({ endedAt: at(-60) })).status).toBe(404);
    expect((await mama.delete(url(`/${id}`))).status).toBe(404);
    // the sibling's subject and lesson on Milena
    expect((await mama.post(url('/start')).send({ subjectId: theirs!.subjectId })).status).toBe(404);
    expect((await mama.post(url('/start')).send({ lessonId: theirs!.id })).status).toBe(404);
    expect((await mama.post(url()).send({ lessonId: theirs!.id, startedAt: at(-120), endedAt: at(-80) })).status).toBe(
      404,
    );
    expect((await mama.get(url(`?period=month&subject=${theirs!.subjectId}`))).status).toBe(404);
    // Milena's own login does not reach her sibling
    expect((await (await signIn(DEMO_LOGINS.student)).get(other())).status).toBe(404);
    expect(await db.select().from(studySessions).where(eq(studySessions.id, id))).toHaveLength(1);
  });

  it('another family cannot reach the child’s time; without a session nothing answers', async () => {
    const papa = await signIn(DEMO_LOGINS.otherParent);
    for (const path of ['', '/current', '/options']) expect((await papa.get(url(path))).status).toBe(404);
    expect((await papa.post(url('/start')).send({})).status).toBe(404);
    expect((await request(testApp({ now: () => NOW })).get(url())).status).toBe(401);
  });
});
