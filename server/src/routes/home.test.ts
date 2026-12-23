import { and, asc, eq, gte, lte, ne } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { finalMarks, marks, schoolYears, subjects, terms } from '../db/schema';
import { DEMO_LOGINS, DEMO_PASSWORD, demoStudents, seedDemo } from '../seed/seed';
import { loadCalendar, loadSubjectIds, storeFinals } from '../sync/store-school';

// Home (screen.home; design.md 5.2, D68): one read, no period of its own

const db = testDb();
// Thursday 15 October 2026, 19:12 in the demo's time zone (the seed builds its diary around it)
const NOW = new Date('2026-10-15T16:12:00Z');
const TODAY = '2026-10-15';
const app = () => testApp({ now: () => NOW });

async function signIn(login: string) {
  const agent = request.agent(app());
  const res = await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD });
  expect(res.status).toBe(200);
  return agent;
}

describe('GET /api/students/:id/home', () => {
  let kids: Awaited<ReturnType<typeof demoStudents>>;
  let milena: (typeof kids)[number];
  let mark: (typeof kids)[number];

  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    kids = await demoStudents(db);
    milena = kids.find((k) => k.grade === 7)!;
    mark = kids.find((k) => k.grade === 1)!;
  });
  afterEach(settle);

  /** The diary's school year of the child (not the year typed in by hand) and its terms in order */
  async function calendarOf(studentId: string) {
    const [year] = await db
      .select()
      .from(schoolYears)
      .where(and(eq(schoolYears.studentId, studentId), ne(schoolYears.source, 'manual')));
    const ts = await db.select().from(terms).where(eq(terms.schoolYearId, year!.id)).orderBy(asc(terms.index));
    return { year: year!, terms: ts };
  }

  /** Subjects of the current year with at least `min` marks in the term so far */
  async function subjectsWithMarks(studentId: string, term: { startDate: string }, min = 3) {
    const rows = await db
      .select({ id: marks.subjectId, values: marks.values })
      .from(marks)
      .where(and(eq(marks.studentId, studentId), gte(marks.date, term.startDate), lte(marks.date, TODAY)));
    const count = new Map<string, number>();
    for (const r of rows) count.set(r.id, (count.get(r.id) ?? 0) + r.values.length);
    return [...count].filter(([, n]) => n >= min).map(([id]) => id);
  }

  it('asks for the session and answers only for a child of the family', async () => {
    expect((await request(app()).get(`/api/students/${milena.id}/home`)).status).toBe(401);
    // the second family follows Mark, not Milena
    const other = await signIn(DEMO_LOGINS.otherParent);
    expect((await other.get(`/api/students/${milena.id}/home`)).status).toBe(404);
    expect((await other.get(`/api/students/${mark.id}/home`)).status).toBe(200);
  });

  it('the term card: the running term, its weeks and school days left, the two tiles, the first term without last year', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const res = await mama.get(`/api/students/${milena.id}/home`);
    expect(res.status).toBe(200);
    const { term } = res.body;
    expect(term).toMatchObject({ kind: 'term', ended: false, finalsPosted: false });
    const cal = await calendarOf(milena.id);
    const running = cal.terms.find((t) => t.startDate <= TODAY && TODAY <= t.endDate)!;
    expect(term.term).toMatchObject({ kind: running.kind, index: running.index });
    expect(term.week).toBeGreaterThanOrEqual(1);
    expect(term.week).toBeLessThanOrEqual(term.weeks);
    expect(term.daysLeft).toBeGreaterThan(0);
    expect(term.count).toBeGreaterThan(0);
    expect(term.month.count).toBeGreaterThan(0);
    if (running.index === cal.terms[0]!.index) {
      // last year was typed in by hand, without terms: nothing to compare the first term with
      expect(term.prev).toBeNull();
      expect(term.verdict).toBeNull();
    }
    // no period anywhere in the answer, no stat tiles, no "Statistics"
    expect(res.body).not.toHaveProperty('period');
    expect(res.body).not.toHaveProperty('bands');
    expect(res.body).not.toHaveProperty('distribution');
  });

  it('is the same whatever period Marks was left on; Attention covers its own 7 days and what is ahead', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const plain = await mama.get(`/api/students/${milena.id}/home`);
    const withPeriod = await mama.get(`/api/students/${milena.id}/home?period=year&offset=1`);
    expect(withPeriod.status).toBe(200);
    expect(withPeriod.body).toEqual(plain.body);
    const { attention, attentionTotal } = plain.body;
    expect(attention.length).toBeLessThanOrEqual(5);
    expect(attentionTotal).toBeGreaterThanOrEqual(attention.length);
    for (const e of attention as { kind: string; date: string }[]) {
      if (e.date <= TODAY) expect(e.date >= '2026-10-09').toBe(true);
    }
    // the "average falling / rising" rows are the month card's subjects
    const movers = new Set(
      [...plain.body.month.down, ...plain.body.month.up].map((r: { subject: { id: string } }) => r.subject.id),
    );
    for (const e of attention as { kind: string; subject: { id: string } | null }[]) {
      if (e.kind === 'average_down' || e.kind === 'average_up') expect(movers.has(e.subject!.id)).toBe(true);
    }
  });

  it('"What changed this month": at most three each way, each row with at most five marks of the last 28 days', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const { month } = (await mama.get(`/api/students/${milena.id}/home`)).body;
    expect(month.down.length).toBeLessThanOrEqual(3);
    expect(month.up.length).toBeLessThanOrEqual(3);
    for (const row of [...month.down, ...month.up]) {
      expect(row.marks.length).toBeGreaterThanOrEqual(1);
      expect(row.marks.length).toBeLessThanOrEqual(5);
      // the threshold is half a step of the scale (by-10: 0.5)
      expect(Math.abs(row.average - row.before)).toBeGreaterThanOrEqual(0.5 - 1e-9);
    }
    for (const row of month.down) expect(row.verdict.tone).toBe('worse');
    for (const row of month.up) expect(row.verdict.tone).toBe('better');
  });

  it('a year without marks: no term, finals or month cards; the tiles count this week', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const res = await mama.get(`/api/students/${mark.id}/home`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ hasMarks: false, term: null, finals: null, month: null });
    expect(res.body.lessonTiles.lessons).toBeGreaterThan(0);
    expect(res.body.nextDay.lessons.length).toBeGreaterThan(0);
  });

  it('the finals card: a forecast, then posting with "as it came out", then all posted', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const cal = await calendarOf(milena.id);
    const running = cal.terms.find((t) => t.startDate <= TODAY && TODAY <= t.endDate)!;
    await db.delete(finalMarks).where(and(eq(finalMarks.studentId, milena.id), eq(finalMarks.periodId, running.id)));

    const forecast = (await mama.get(`/api/students/${milena.id}/home`)).body.finals;
    expect(forecast.card.phase).toBe('forecast');
    const projected = await subjectsWithMarks(milena.id, running);
    expect(forecast.card.count).toBe(projected.length);
    expect(forecast.card.down.length).toBeLessThanOrEqual(3);
    expect(forecast.card.up.length).toBeLessThanOrEqual(2);
    for (const r of forecast.card.down) expect(r.final).toBeLessThan(r.from);
    // the first term of a year whose last year has no terms: no bar to compare with
    if (running.index === cal.terms[0]!.index) expect(forecast.card.prev).toBeNull();
    expect(forecast.annual).toBeNull();

    // the teacher posts one final, lower than it came out
    const subjectRows = await db.select().from(subjects).where(eq(subjects.schoolYearId, cal.year.id));
    const nameOf = (id: string) => subjectRows.find((s) => s.id === id)!.name;
    const [first, ...rest] = projected;
    const post = (subjectId: string, mark: number, expected: number | null) =>
      db.insert(finalMarks).values({
        studentId: milena.id,
        schoolYearId: cal.year.id,
        subjectId,
        subjectName: nameOf(subjectId),
        periodId: running.id,
        raw: String(mark),
        mark,
        kind: 'numeric',
        source: 'api',
        firstSeenAt: NOW,
        expected,
      });
    await post(first!, 5, 8);
    const posting = (await mama.get(`/api/students/${milena.id}/home`)).body;
    expect(posting.finals.card).toMatchObject({ phase: 'posting', postedCount: 1, asExpected: 0, hasExpected: true });
    expect(posting.finals.card.differs).toEqual([
      { subject: expect.objectContaining({ id: first }), expected: 8, posted: 5 },
    ]);
    expect(posting.finals.card.nowPosted.low).toBe(1);
    // edge rows are for subjects still open only
    for (const r of [...posting.finals.card.down, ...posting.finals.card.up]) expect(r.subject.id).not.toBe(first);
    expect(posting.term.finalsPosted).toBe(false);

    for (const id of rest) await post(id, 7, 7);
    const posted = (await mama.get(`/api/students/${milena.id}/home`)).body;
    expect(posted.finals.card).toMatchObject({ phase: 'posted', down: [], up: [], asExpected: rest.length });
    expect(posted.term.finalsPosted).toBe(true);
  });

  it('a final from before "as it came out" was kept is compared with the marks up to the day it was posted', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const cal = await calendarOf(milena.id);
    const running = cal.terms.find((t) => t.startDate <= TODAY && TODAY <= t.endDate)!;
    await db.delete(finalMarks).where(and(eq(finalMarks.studentId, milena.id), eq(finalMarks.periodId, running.id)));
    const [subjectId] = await subjectsWithMarks(milena.id, running);
    const [s] = await db.select().from(subjects).where(eq(subjects.id, subjectId!));
    await db.insert(finalMarks).values({
      studentId: milena.id,
      schoolYearId: cal.year.id,
      subjectId: subjectId!,
      subjectName: s!.name,
      periodId: running.id,
      date: TODAY,
      raw: '1',
      mark: 1,
      kind: 'numeric',
      source: 'manual',
    });
    const card = (await mama.get(`/api/students/${milena.id}/home`)).body.finals.card;
    expect(card.hasExpected).toBe(true);
    expect(card.differs).toEqual([expect.objectContaining({ posted: 1, expected: expect.any(Number) })]);
  });
});

describe('"as it came out" is kept with the final (final_marks.expected)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
  });
  afterEach(settle);

  it('is the projection on the day the final was first seen, and does not move when marks or the final change', async () => {
    const kids = await demoStudents(db);
    const milena = kids.find((k) => k.grade === 7)!;
    const loaded = (await loadCalendar(db, milena.id, TODAY))!;
    const subjectIds = await loadSubjectIds(db, milena.id, loaded.stored.schoolYearId);
    const running = loaded.calendar.terms.find((t) => t.start <= TODAY && TODAY <= t.end)!;
    const rows = await db
      .select({ id: marks.subjectId, values: marks.values })
      .from(marks)
      .where(and(eq(marks.studentId, milena.id), gte(marks.date, running.start), lte(marks.date, TODAY)));
    const counted = new Map<string, number>();
    // marks, not values: each one is a single 1 below
    for (const r of rows) counted.set(r.id, (counted.get(r.id) ?? 0) + 1);
    const [a, b] = [...subjectIds].filter(([, id]) => (counted.get(id) ?? 0) >= 3);
    expect(a && b).toBeTruthy();
    const nameOf = async (id: string) => (await db.select().from(subjects).where(eq(subjects.id, id)))[0]!.name;
    const finalOf = async (subjectExternalId: string, value: number) => ({
      subjectExternalId,
      subjectName: await nameOf(subjectIds.get(subjectExternalId)!),
      termExternalId: running.externalId,
      raw: String(value),
      value,
      kind: 'numeric' as const,
    });
    const stored = async (subjectId: string) =>
      (
        await db
          .select({ expected: finalMarks.expected })
          .from(finalMarks)
          .where(
            and(
              eq(finalMarks.subjectId, subjectId),
              eq(finalMarks.periodId, loaded.stored.termIds.get(running.externalId)!),
            ),
          )
      )[0]?.expected;

    await storeFinals(db, milena, loaded.stored, subjectIds, [await finalOf(a![0], 6)], NOW);
    const first = await stored(a![1]);
    expect(first).toEqual(expect.any(Number));

    // every mark of the term turns into a 1: a new projection would be 1, the kept one does not move
    await db
      .update(marks)
      .set({ values: [1] })
      .where(and(eq(marks.studentId, milena.id), gte(marks.date, running.start), lte(marks.date, TODAY)));
    const later = new Date(NOW.getTime() + 3_600_000);
    await storeFinals(db, milena, loaded.stored, subjectIds, [await finalOf(a![0], 7), await finalOf(b![0], 7)], later);
    expect(await stored(a![1])).toBe(first);
    // a final seen for the first time now gets today's projection
    expect(await stored(b![1])).toBe(1);
  });
});
