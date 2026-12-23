import {
  addDays,
  canProject,
  finalsCard,
  homeWindow,
  lastDays,
  minDate,
  monthChanges,
  periodStats,
  projectedAnnual,
  projectedOf,
  projectFinal,
  termDecides,
  termFigures,
  termKind,
  termSubject,
} from '@marksy/core';
import type { DateRange, FinalsCard, FinalsSubject, MarkFact, MonthChange, TermKind, YearTerm } from '@marksy/core';
import { and, desc, eq, isNull, lt } from 'drizzle-orm';
import { z } from 'zod';
import { finalMarks, schoolYears, terms } from '../db/schema';
import type { AppDeps } from '../http/context';
import { registry } from '../openapi';
import { childEvent, lessonOut, markChip, nowLine as nowLineOut, subjectRef } from '../routes/read-schemas';
import { localTime } from '../sync/time';
import type { ChildContext, ResolvedPeriod, TermRow } from './context';
import { resolvePeriod } from './context';
import { chipOf, factOf, lessonCounts, lessonsIn, marksIn, refOf, subjectsOf } from './data';
import { childEvents } from './events';
import type { AverageMove } from './events';
import { finalsOf, lastYearFinals, postedOn } from './finals';
import type { FinalRow } from './finals';
import { nearGoalOut, nearGoals } from './goals';
import { nowLine } from './now';

// Home (screen.home; docs/design.md 5.2, ux-principles D68) in one read: how the child is doing now. The term (or the
// school year without terms) against the previous one, the last 28 days against the 28 before, the finals the term is
// heading to, what changed this month, and the day's news. Home has no period: nothing here reads the shared period of
// the mark screens. The maths is @marksy/core's (home/home.ts); this file only finds the rows it needs.

/** Each list block on Home shows at most five rows, then its button */
const FIVE = 5;
/** Attention on Home: the facts of the last 7 days, and what is ahead */
export const ATTENTION_DAYS = 7;

const verdictOut = z.object({
  tone: z.enum(['better', 'worse', 'same']),
  arrow: z.enum(['up', 'down', 'flat']),
  slight: z.boolean(),
});
const levelsOut = z.object({ critical: z.number(), low: z.number(), good: z.number(), top: z.number() });

/** A term named through i18n by its kind and number ("Quarter II", period.termN.*), or by the diary's own label */
const termNameOut = z.object({
  kind: termKind,
  index: z.number(),
  label: z.string(),
  shortLabel: z.string().nullable(),
});

/** What "before" is: the previous term of this year, the last term of last year, or last school year */
const prevOut = z.object({
  /** null: last school year as a whole (a school without terms) */
  term: termNameOut.nullable(),
  /** The comparison reaches into last school year (home.term.prevLastYear.*, home.year.prev) */
  lastYear: z.boolean(),
  /** "2025/26": the school year of the comparison when it is last year */
  yearLabel: z.string().nullable(),
});

// not registered: a registered schema that is nullable comes out of the generator as `T & (Record<string, never> | null)`
const homeTermOut = z.object({
  kind: z.enum(['term', 'year']),
  /** The term; null for a school without terms (the school year) */
  term: termNameOut.nullable(),
  yearLabel: z.string().nullable(),
  from: z.string(),
  to: z.string(),
  week: z.number(),
  weeks: z.number(),
  /** School days left: not the school's weekend, not holidays */
  daysLeft: z.number(),
  /** Between terms: the term that just ended */
  ended: z.boolean(),
  /** Every subject's final of the term is posted ("finals posted", home.term.finalsPosted) */
  finalsPosted: z.boolean(),
  average: z.number().nullable(),
  count: z.number(),
  /** Under 8 marks: "only N marks so far, too early to judge" (home.term.early) */
  early: z.boolean(),
  prev: prevOut.extend({ average: z.number().nullable() }).nullable(),
  verdict: verdictOut.nullable(),
  month: z.object({
    average: z.number().nullable(),
    count: z.number(),
    before: z.number().nullable(),
    verdict: verdictOut.nullable(),
  }),
});

const edgeRowOut = z.object({ subject: subjectRef, from: z.number(), when: z.number(), final: z.number() });

const finalsCardOut = registry.register(
  'HomeFinalsCard',
  z.object({
    phase: z.enum(['forecast', 'posting', 'posted']),
    count: z.number(),
    postedCount: z.number(),
    /** Per level of the scale: posted and projected together */
    now: levelsOut,
    /** The solid parts of the bar (posted) */
    nowPosted: levelsOut,
    /** The striped parts (still a projection) */
    nowProjected: levelsOut,
    /** The previous term's posted finals, or last year's annual marks */
    prev: levelsOut.nullable(),
    verdict: verdictOut.nullable(),
    /** Subjects more (+) or fewer (−) in the top level and below the good level than before */
    shift: z.object({ top: z.number(), low: z.number() }).nullable(),
    /** "Posted not as it came out" (home.finals.differs) */
    differs: z.array(z.object({ subject: subjectRef, expected: z.number(), posted: z.number() })),
    asExpected: z.number(),
    hasExpected: z.boolean(),
    /** "May get worse": the next mark `when` or worse makes the rounded final `final` (from `from`) */
    down: z.array(edgeRowOut),
    /** "May get better": the next mark `when` or better */
    up: z.array(edgeRowOut),
  }),
);

const monthRowOut = z.object({
  subject: subjectRef,
  average: z.number(),
  before: z.number(),
  verdict: verdictOut,
  /** The subject's marks of the last 28 days, oldest first, at most five */
  marks: z.array(markChip),
});

export const homeOut = z.object({
  hasMarks: z.boolean(),
  now: nowLineOut.nullable(),
  /** The most recent school day with marks up to today (today on a school day, Friday at the weekend) */
  lastDay: z
    .object({
      date: z.string(),
      marks: z.array(
        z.object({
          subject: subjectRef,
          mark: markChip,
          workType: z.string().nullable(),
          comment: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
  /** A year without marks (D49): this week's lessons and homework against last week's; null with a scale */
  lessonTiles: z
    .object({
      lessons: z.number(),
      homework: z.number(),
      prevLessons: z.number().nullable(),
      prevHomework: z.number().nullable(),
    })
    .nullable(),
  /** The term card; null without marks or before the first term */
  term: homeTermOut.nullable(),
  /** The finals card: projections with a final rule that can compute them, posted finals in any case */
  finals: z
    .object({
      /** null: a school without terms, the card is about the year and its annual marks */
      term: termNameOut.nullable(),
      prev: prevOut.nullable(),
      card: finalsCardOut,
      /** The last term of the year: the annual marks as they stand ("Year: forecast", home.finals.year) */
      annual: z.object({ card: finalsCardOut, lastYearLabel: z.string().nullable() }).nullable(),
    })
    .nullable(),
  /** "What changed this month" (home.month.*); null without marks */
  month: z.object({ down: z.array(monthRowOut), up: z.array(monthRowOut) }).nullable(),
  /** Attention (screen.events) over the last 7 days and what is ahead, at most five */
  attention: z.array(childEvent),
  attentionTotal: z.number(),
  /** The next school day after today with its lessons (the compact LessonRow) */
  nextDay: z.object({ date: z.string(), lessons: z.array(lessonOut) }).nullable(),
  /** "Close to the goal" (home.nearGoal.mixed): a student's Home; null with guidance off */
  nearGoals: z.array(nearGoalOut).nullable(),
});

type HomeOut = z.infer<typeof homeOut>;
type TermName = z.infer<typeof termNameOut>;
type Prev = z.infer<typeof prevOut>;

const nameOf = (t: Pick<TermRow, 'kind' | 'index' | 'label' | 'shortLabel'>): TermName => ({
  kind: t.kind as TermKind,
  index: t.index,
  label: t.label,
  shortLabel: t.shortLabel,
});

const rangeOf = (t: TermRow): DateRange => ({ from: t.startDate, to: t.endDate });

/** Last school year before the current one, with its last term */
async function lastYearOf(deps: AppDeps, ctx: ChildContext) {
  if (!ctx.year) return null;
  const [year] = await deps.db
    .select()
    .from(schoolYears)
    .where(and(eq(schoolYears.studentId, ctx.student.id), lt(schoolYears.startDate, ctx.year.startDate)))
    .orderBy(desc(schoolYears.startDate))
    .limit(1);
  if (!year) return null;
  const [term] = await deps.db
    .select()
    .from(terms)
    .where(eq(terms.schoolYearId, year.id))
    .orderBy(desc(terms.index))
    .limit(1);
  return { year, term: term ?? null };
}

/** The numeric posted finals of one term, or with null the annual marks of a year */
async function postedFinals(deps: AppDeps, ctx: ChildContext, schoolYearId: string, termId: string | null) {
  const rows = await deps.db
    .select({ mark: finalMarks.mark })
    .from(finalMarks)
    .where(
      and(
        eq(finalMarks.studentId, ctx.student.id),
        eq(finalMarks.schoolYearId, schoolYearId),
        termId ? eq(finalMarks.periodId, termId) : isNull(finalMarks.periodId),
        eq(finalMarks.role, 'final'),
      ),
    );
  return rows.map((r) => r.mark).filter((v): v is number => v != null);
}

/**
 * "As it came out" (design.md 5.2): kept with the final when the collector first saw it (final_marks.expected); for
 * rows from before that column and finals entered by hand, the projection of the marks up to the day it was posted
 */
export function expectedOf(ctx: ChildContext, f: FinalRow, windowMarks: readonly MarkFact[]): number | null {
  if (f.expected != null) return f.expected;
  if (!ctx.scale) return null;
  const day = postedOn(f, ctx.timezone);
  return projectedOf(ctx.scale, day ? windowMarks.filter((m) => m.date <= day) : windowMarks);
}

/** The finals card with its subjects named */
function namedCard(ctx: ChildContext, card: FinalsCard, names: ReadonlyMap<string, string>) {
  const ref = (id: string) => refOf(ctx, id, names.get(id) ?? '');
  return {
    ...card,
    differs: card.differs.map(({ subjectId, ...d }) => ({ subject: ref(subjectId), ...d })),
    down: card.down.map(({ subjectId, ...r }) => ({ subject: ref(subjectId), ...r })),
    up: card.up.map(({ subjectId, ...r }) => ({ subject: ref(subjectId), ...r })),
  };
}

/** The window before and what to call it: the term before; for the first term last year's last; without terms last year */
async function previousOf(deps: AppDeps, ctx: ChildContext, index: number | null, facts: readonly MarkFact[]) {
  let range: DateRange | null = null;
  let prev: Prev | null = null;
  let finals: number[] | null = null;
  if (index != null && index > 0) {
    const p = ctx.termRows[index - 1]!;
    range = rangeOf(p);
    prev = { term: nameOf(p), lastYear: false, yearLabel: null };
    finals = await postedFinals(deps, ctx, ctx.year!.id, p.id);
  } else {
    const last = await lastYearOf(deps, ctx);
    if (last && index != null && last.term) {
      range = rangeOf(last.term);
      prev = { term: nameOf(last.term), lastYear: true, yearLabel: last.year.label };
      finals = await postedFinals(deps, ctx, last.year.id, last.term.id);
    } else if (last && index == null) {
      range = { from: last.year.startDate, to: last.year.endDate };
      prev = { term: null, lastYear: true, yearLabel: last.year.label };
      finals = await postedFinals(deps, ctx, last.year.id, null);
    }
  }
  if (!range || !prev) return null;
  // a window before that Marksy holds nothing of is no comparison: "nothing to compare with" (period.nothingToCompare)
  if (periodStats(ctx.scale!, facts, range).count === 0 && !finals?.length) return null;
  return { range, prev, finals };
}

export async function homeOf(deps: AppDeps, ctx: ChildContext): Promise<HomeOut> {
  const scale = ctx.scale;
  const all = await marksIn(deps.db, ctx.student.id);
  const facts = all.map(factOf);
  const subjectRows = await subjectsOf(deps.db, ctx);
  const names = new Map(subjectRows.map((s) => [s.id, s.name]));

  // the day's news, as Home always had it
  const upToToday = all.filter((x) => x.date <= ctx.today);
  const lastDate = upToToday
    .map((x) => x.date)
    .sort()
    .at(-1);
  const ahead = await lessonsIn(deps.db, ctx, { from: addDays(ctx.today, 1), to: addDays(ctx.today, 14) });
  const nextDate = ahead.map((l) => l.date).sort()[0];
  const nextDay = nextDate ? { date: nextDate, lessons: ahead.filter((l) => l.date === nextDate) } : null;
  const today = await lessonsIn(deps.db, ctx, { from: ctx.today, to: ctx.today });

  // what changed this month, and Attention's "average falling / rising" from the same comparison (D68)
  const moved = scale
    ? monthChanges(
        scale,
        facts,
        ctx.today,
        subjectRows.map((s) => s.id),
      )
    : null;
  const recent = lastDays(ctx.today);
  const recentOf = (subjectId: string) =>
    all.filter((m) => m.subjectId === subjectId && m.values.length && m.date >= recent.from && m.date <= recent.to);
  const monthRow = (x: MonthChange) => ({
    subject: refOf(ctx, x.subjectId, names.get(x.subjectId) ?? ''),
    average: x.average,
    before: x.before,
    verdict: x.verdict,
    marks: recentOf(x.subjectId)
      .sort((a, b) => a.date.localeCompare(b.date) || a.firstSeenAt.getTime() - b.firstSeenAt.getTime())
      .slice(-FIVE)
      .map((m) => chipOf(scale, m)),
  });
  const averages: AverageMove[] = moved
    ? [...moved.down, ...moved.up].map((x) => ({
        subjectId: x.subjectId,
        trend: x.verdict.tone === 'worse' ? 'down' : 'up',
        average: x.average,
        prevAverage: x.before,
        delta: Math.round((x.average - x.before) * 100) / 100,
        count: recentOf(x.subjectId).reduce((n, m) => n + m.values.length, 0),
      }))
    : [];
  // Home's own window, whatever Marks was left on: the last 7 days, and what is ahead
  const attentionWindow: ResolvedPeriod = {
    kind: 'custom',
    offset: 0,
    from: addDays(ctx.today, -(ATTENTION_DAYS - 1)),
    to: ctx.today,
    end: ctx.today,
    instance: null,
  };
  const events = await childEvents(deps.db, ctx, attentionWindow, { averages });

  const base: HomeOut = {
    hasMarks: !!scale,
    now: nowLine(today, localTime(ctx.now, ctx.timezone).minutes, nextDay),
    lastDay: lastDate
      ? {
          date: lastDate,
          marks: upToToday
            .filter((x) => x.date === lastDate)
            .map((x) => ({
              subject: refOf(ctx, x.subjectId, x.subjectName),
              mark: chipOf(scale, x),
              workType: x.workType,
              comment: x.comment,
            })),
        }
      : null,
    // a year without marks (D49): its tiles count this week
    lessonTiles: scale
      ? null
      : await lessonCounts(deps.db, ctx, resolvePeriod(ctx, { period: 'week', offset: 0 }, 'lessons')),
    term: null,
    finals: null,
    month: moved ? { down: moved.down.map(monthRow), up: moved.up.map(monthRow) } : null,
    attention: events.slice(0, FIVE),
    attentionTotal: events.length,
    nextDay,
    nearGoals: await nearGoals(deps, ctx),
  };
  if (!scale || !ctx.year) return base;

  const termRows = ctx.caps.terms === 'none' ? [] : ctx.termRows;
  const window = homeWindow({
    today: ctx.today,
    schoolYear: { from: ctx.year.startDate, to: ctx.year.endDate },
    terms: termRows.map((t) => ({ id: t.id, start: t.startDate, end: t.endDate })),
    holidays: ctx.holidayRows,
    weekend: ctx.manifest.calendar.weekend,
  });
  if (!window) return base;
  const term = window.index != null ? termRows[window.index]! : null;
  const before = await previousOf(deps, ctx, window.index, facts);
  const figures = termFigures(scale, facts, ctx.today, { from: window.from, to: window.to }, before?.range ?? null);

  // each subject of the window: its marks so far, the teacher's final, "as it came out"
  const finals = await finalsOf(deps.db, ctx);
  const upTo = minDate(window.to, ctx.today);
  const marksOf = (subjectId: string, range: DateRange) =>
    facts.filter((m) => m.subjectId === subjectId && m.date >= range.from && m.date <= range.to);
  const project = canProject(scale);
  const finalOf = (subjectId: string, periodId: string | null) =>
    finals.find((x) => x.subjectId === subjectId && x.periodId === periodId);
  const subjects: FinalsSubject[] = subjectRows.map((s) => {
    const own = marksOf(s.id, { from: window.from, to: upTo });
    const f = finalOf(s.id, term?.id ?? null);
    const item = termSubject(scale, s.id, own, f?.mark ?? null, f ? expectedOf(ctx, f, own) : null);
    // a final rule that is not a calculation: posted finals only
    return project ? item : { ...item, projected: null, edge: null };
  });
  // a diary that sends no finals has no finals card and no way to the finals screen (providers.md 10)
  const card = ctx.caps.finalMarks ? finalsCard(scale, subjects, before?.finals ?? null) : null;

  // the last term: the annual marks as they stand, against last year's annual marks
  let annual: NonNullable<HomeOut['finals']>['annual'] = null;
  if (card && term && termRows.length > 1 && window.index === termRows.length - 1 && project) {
    const lastAnnual = await lastYearFinals(deps.db, ctx);
    const yearSubjects: FinalsSubject[] = subjectRows.map((s) => {
      const current = subjects.find((x) => x.subjectId === s.id)!;
      const posted = (t: TermRow) => finalOf(s.id, t.id)?.mark ?? null;
      const yearTerms: YearTerm[] = termRows.map((t) => {
        const p = posted(t);
        if (p != null) return { posted: p, average: null };
        // the running term goes in as projected, once it has enough marks
        if (t.id === term.id) return { posted: null, average: current.projected };
        return { posted: null, average: periodStats(scale, marksOf(s.id, rangeOf(t))).average };
      });
      const others = termRows
        .filter((t) => t.id !== term.id)
        .map((t) => posted(t) ?? projectFinal(scale, periodStats(scale, marksOf(s.id, rangeOf(t))).average))
        .filter((v): v is number => v != null);
      const yf = finalOf(s.id, null);
      // "Decided by <last term>": the current term's final still moves the annual mark
      const open = !yf && current.posted == null && current.projected != null && others.length === termRows.length - 1;
      const decides = open ? termDecides(scale, others, current.projected!) : null;
      return {
        subjectId: s.id,
        projected: projectedAnnual(scale, yearTerms, marksOf(s.id, { from: ctx.year!.startDate, to: ctx.today })),
        posted: yf?.mark ?? null,
        expected: yf?.expected ?? null,
        edge: decides ? { projected: current.projected!, ...decides } : null,
      };
    });
    const lastValues = lastAnnual
      ? [...lastAnnual.byName.values()].map((v) => v.value).filter((v): v is number => v != null)
      : null;
    const yearCard = finalsCard(scale, yearSubjects, lastValues);
    if (yearCard) annual = { card: namedCard(ctx, yearCard, names), lastYearLabel: lastAnnual?.year.label ?? null };
  }

  return {
    ...base,
    term: {
      kind: window.kind,
      term: term ? nameOf(term) : null,
      yearLabel: ctx.year.label,
      from: window.from,
      to: window.to,
      week: window.week,
      weeks: window.weeks,
      daysLeft: window.daysLeft,
      ended: window.ended,
      finalsPosted: card?.phase === 'posted',
      average: figures.average,
      count: figures.count,
      early: figures.early,
      prev: before ? { ...before.prev, average: figures.prevAverage } : null,
      verdict: before ? figures.verdict : null,
      month: figures.month,
    },
    finals: card
      ? { term: term ? nameOf(term) : null, prev: before?.prev ?? null, card: namedCard(ctx, card, names), annual }
      : null,
  };
}
