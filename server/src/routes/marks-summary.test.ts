import { and, asc, eq, ne } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { schoolYears, terms } from '../db/schema';
import { DEMO_LOGINS, DEMO_PASSWORD, demoStudents, seedDemo } from '../seed/seed';

// Marks' summary card and its level filter (screen.marks; design.md 5.3a, D69), and the first term's comparison with
// last year (5.3)

const db = testDb();
// Thursday 15 October 2026 in the demo's time zone: the first quarter is running
const NOW = new Date('2026-10-15T16:12:00Z');
const app = () => testApp({ now: () => NOW });

type Summary = {
  average: number | null;
  count: number;
  levels: Record<'critical' | 'low' | 'good' | 'top', number>;
  prev: { average: number | null; count: number; levels: Record<string, number> } | null;
  prevPeriod: { kind: string; offset: number; from: string; to: string; termIndex: number | null } | null;
  lastYear: boolean;
  verdict: { tone: string; arrow: string; slight: boolean } | null;
  shift: { top: string | null; low: string | null } | null;
};

async function signIn() {
  const agent = request.agent(app());
  const res = await agent.post('/api/auth/login').send({ login: DEMO_LOGINS.parent, password: DEMO_PASSWORD });
  expect(res.status).toBe(200);
  return agent;
}

describe('GET /api/students/:id/marks/summary', () => {
  let milena: Awaited<ReturnType<typeof demoStudents>>[number];

  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    milena = (await demoStudents(db)).find((k) => k.grade === 7)!;
  });
  afterEach(settle);

  const summary = async (agent: Awaited<ReturnType<typeof signIn>>, q: string) => {
    const res = await agent.get(`/api/students/${milena.id}/marks/summary?${q}`);
    expect(res.status).toBe(200);
    return res.body as { period: { kind: string; offset: number; from: string; to: string }; summary: Summary | null };
  };

  it('asks for the session', async () => {
    expect((await request(app()).get(`/api/students/${milena.id}/marks/summary`)).status).toBe(401);
  });

  it('each kind against the previous instance of the same kind; the counts are the feed marks of each level', async () => {
    const mama = await signIn();
    for (const [period, offset] of [
      ['week', 0],
      ['week', 2],
      ['month', 0],
      ['quarter', 0],
      ['year', 0],
    ] as const) {
      const { period: p, summary: s } = await summary(mama, `period=${period}&offset=${offset}`);
      expect(s, `${period} ${offset}`).not.toBeNull();
      const levels = Object.values(s!.levels).reduce((a, b) => a + b, 0);
      expect(levels).toBe(s!.count);
      if (period === 'week' || period === 'month') {
        // the one right before
        expect(s!.prevPeriod).toMatchObject({ kind: p.kind, offset: offset + 1 });
        expect(s!.prevPeriod!.to < p.from).toBe(true);
      }
    }
    // the first quarter without a last year's term, and the first year: nothing before of their kind
    expect((await summary(mama, 'period=quarter')).summary!.prevPeriod).toBeNull();
    expect((await summary(mama, 'period=quarter')).summary!.verdict).toBeNull();
  });

  it('the level filter: the feed shows only the marks at that level, and the card never counts it', async () => {
    const mama = await signIn();
    const { summary: s } = await summary(mama, 'period=month');
    const level = (['good', 'top', 'low', 'critical'] as const).find((l) => s!.levels[l] > 0)!;
    const feed = await mama.get(`/api/students/${milena.id}/marks?period=month&level=${level}&limit=200`);
    expect(feed.status).toBe(200);
    const items = feed.body.items as { type: string; mark: { band: string | null } }[];
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.type === 'mark')).toBe(true);
    expect(items.some((i) => i.mark.band === level)).toBe(true);
    // the whole feed is larger, and the card's counts do not depend on the level
    const all = await mama.get(`/api/students/${milena.id}/marks?period=month&limit=200`);
    expect((all.body.items as unknown[]).length).toBeGreaterThan(items.length);
    expect((await summary(mama, `period=month&level=${level}`)).summary).toEqual(s);
  });

  it('tags narrow the card; "Only the teacher\'s comments" hides it', async () => {
    const mama = await signIn();
    const tags = (await mama.get(`/api/students/${milena.id}/tags`)).body.tags as { id: string }[];
    const year = (await summary(mama, 'period=year')).summary!;
    const tagged = (await summary(mama, `period=year&tags=${tags[0]!.id}`)).summary!;
    expect(tagged.count).toBeLessThan(year.count);
    expect((await summary(mama, 'period=year&comments=only')).summary).toBeNull();
  });

  it("the first term compares with last year's last term when Marksy has it", async () => {
    const mama = await signIn();
    // the seed's earlier year (typed in by hand) gets its fourth quarter
    const [past] = await db
      .select()
      .from(schoolYears)
      .where(and(eq(schoolYears.studentId, milena.id), eq(schoolYears.source, 'manual')));
    const [current] = await db
      .select()
      .from(schoolYears)
      .where(and(eq(schoolYears.studentId, milena.id), ne(schoolYears.source, 'manual')));
    const [q1] = await db.select().from(terms).where(eq(terms.schoolYearId, current!.id)).orderBy(asc(terms.index));
    await db.insert(terms).values({
      schoolYearId: past!.id,
      externalId: 'last-q4',
      kind: q1!.kind,
      index: 4,
      label: 'IV',
      startDate: past!.endDate.replace(/-\d{2}-\d{2}$/, '-04-01'),
      endDate: past!.endDate,
    });
    const s = (await summary(mama, 'period=quarter')).summary!;
    expect(s.lastYear).toBe(true);
    expect(s.prevPeriod).toMatchObject({ kind: 'term', offset: 1, termIndex: 4, to: past!.endDate });
    // Marksy has no marks of it: "no marks before", no verdict
    expect(s.prev).toMatchObject({ count: 0 });
    expect(s.verdict).toBeNull();
    // the navigator still stops at the first term; the period list names last year's term for "was:"
    const periods = (await mama.get(`/api/students/${milena.id}/periods`)).body;
    expect(periods.instances.term.map((i: { offset: number }) => i.offset)).toEqual([0]);
    expect(periods.lastYearTerm).toEqual({ termKind: q1!.kind, termIndex: 4 });
    // Subjects compare with it too
    const subjects = (await mama.get(`/api/students/${milena.id}/subjects?period=quarter`)).body.subjects as {
      comparison: { previous: string } | null;
    }[];
    expect(subjects.some((x) => x.comparison?.previous === 'empty')).toBe(true);
  });
});
