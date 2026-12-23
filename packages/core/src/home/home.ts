import { estimateYear, neededAverage, projectFinal, projectYear } from '../grading/goal';
import { EARLY_MARKS, MONTH_DAYS, MONTH_MIN_MARKS, PROJECT_MIN_MARKS, VERDICT } from '../grading/home-rules';
import type { YearTerm } from '../grading/goal';
import { clean, roundHalfUp } from '../grading/round';
import { activeBands, average, bandOf, compare, scaleUnit, scaleValues } from '../grading/scale';
import type { Weighted } from '../grading/scale';
import type { BandRole, GradingScale } from '../grading/types';
import type { DateRange, ISODate } from '../model/schemas';
import { addDays, daysBetween, minDate, weekdayOf } from '../marks/dates';
import { periodStats } from '../marks/stats';
import type { MarkFact } from '../marks/stats';

// Home (docs/design.md 5.2, ux-principles D68): how the child is doing now, without a period of its own. The current
// term against the previous one, the last 28 days against the 28 before, the finals the term is heading to and what is
// on their edge, what moved this month. Pure functions over canonical data; the server feeds them, the app lays out.
// The thresholds are grading rules (../grading/home-rules), in scale units.
export { EARLY_MARKS, MONTH_DAYS, MONTH_MIN_MARKS, PROJECT_MIN_MARKS, VERDICT };

// ---------------------------------------------------------------------------------------------------------- verdicts

export type VerdictTone = 'better' | 'worse' | 'same';

export interface Verdict {
  /** Whether the move is good on this scale: the colour and the word */
  tone: VerdictTone;
  /** Where the number went: on a scale where 1 is best, a falling average is "better" with a down arrow */
  arrow: 'up' | 'down' | 'flat';
  /** "a little" (home.verdict.slightBetter): over `same`, under VERDICT.clear */
  slight: boolean;
}

const EPS = 1e-9;

/**
 * One rule for every comparison on Home: under `same` scale units "as before", under VERDICT.clear "a little better /
 * worse", otherwise "better / worse". null when either side is missing: nothing to compare with is not "as before".
 */
export function verdictOf(
  scale: GradingScale,
  now: number | null | undefined,
  before: number | null | undefined,
  same: number = VERDICT.same,
): Verdict | null {
  if (now == null || before == null) return null;
  const raw = clean(now - before);
  const d = scale.higherIsBetter ? raw : -raw;
  const u = scaleUnit(scale);
  if (Math.abs(d) < same * u - EPS) return { tone: 'same', arrow: 'flat', slight: false };
  return {
    tone: d > 0 ? 'better' : 'worse',
    arrow: raw > 0 ? 'up' : 'down',
    slight: Math.abs(d) < VERDICT.clear * u - EPS,
  };
}

// ----------------------------------------------------------------------------------------------------------- windows

/** The last `days` days up to today */
export function lastDays(today: ISODate, days: number = MONTH_DAYS): DateRange {
  return { from: addDays(today, -(days - 1)), to: today };
}

/** The window of the same length right before `r` */
export function windowBefore(r: DateRange): DateRange {
  const len = daysBetween(r.from, r.to) + 1;
  return { from: addDays(r.from, -len), to: addDays(r.from, -1) };
}

export interface HomeCalendar {
  today: ISODate;
  schoolYear: DateRange | null;
  /** The terms of the current school year, in order */
  terms: readonly { id: string; start: ISODate; end: ISODate }[];
  holidays: readonly { start: ISODate; end: ISODate }[];
  /** The school's weekend (manifest.calendar.weekend, 0 = Sunday) */
  weekend: readonly number[];
}

export interface HomeWindow {
  /** A term, or the school year of a school without terms */
  kind: 'term' | 'year';
  /** The term's position in HomeCalendar.terms; null for the year */
  index: number | null;
  from: ISODate;
  to: ISODate;
  /** "Week 7 of 9" (home.term.week); the last week once the window has ended */
  week: number;
  weeks: number;
  /** School days after today to the end: not the weekend, not holidays */
  daysLeft: number;
  /** Between terms (or after the school year): the window is the one that just ended */
  ended: boolean;
}

function isHoliday(cal: HomeCalendar, d: ISODate): boolean {
  return cal.holidays.some((h) => d >= h.start && d <= h.end);
}

/** School days in (after, to]: neither the school's weekend nor a holiday */
export function schoolDaysLeft(cal: HomeCalendar, after: ISODate, to: ISODate): number {
  let n = 0;
  for (let d = addDays(after, 1); d <= to; d = addDays(d, 1)) {
    if (!cal.weekend.includes(weekdayOf(d)) && !isHoliday(cal, d)) n++;
  }
  return n;
}

/**
 * The window Home talks about: the running term; between terms the one that just ended, until the next one starts; a
 * school without terms has the school year. null before the first term (or before the school year).
 */
export function homeWindow(cal: HomeCalendar): HomeWindow | null {
  const { today } = cal;
  let kind: HomeWindow['kind'] = 'term';
  let index: number | null = null;
  let range: DateRange | null = null;
  if (cal.terms.length) {
    const running = cal.terms.findIndex((t) => t.start <= today && today <= t.end);
    const ended = cal.terms.reduce((found, t, i) => (t.end < today ? i : found), -1);
    index = running >= 0 ? running : ended >= 0 ? ended : null;
    if (index == null) return null;
    const t = cal.terms[index]!;
    range = { from: t.start, to: t.end };
  } else if (cal.schoolYear && cal.schoolYear.from <= today) {
    kind = 'year';
    range = cal.schoolYear;
  }
  if (!range) return null;
  const ended = range.to < today;
  const weeks = Math.max(1, Math.ceil((daysBetween(range.from, range.to) + 1) / 7));
  const week = ended ? weeks : Math.min(weeks, Math.floor(daysBetween(range.from, today) / 7) + 1);
  return {
    kind,
    index,
    from: range.from,
    to: range.to,
    week,
    weeks,
    daysLeft: ended ? 0 : schoolDaysLeft(cal, today, range.to),
    ended,
  };
}

// ------------------------------------------------------------------------------------------------------- the term card

export interface TermFigures {
  /** The window's average over all its marks so far */
  average: number | null;
  count: number;
  early: boolean;
  /** The previous term (or last year for a school without terms); null when Marksy does not have it */
  prevAverage: number | null;
  verdict: Verdict | null;
  month: { average: number | null; count: number; before: number | null; verdict: Verdict | null };
}

/** The term card's two tiles: the window so far against `prev`, the last 28 days against the 28 before */
export function termFigures(
  scale: GradingScale,
  facts: readonly MarkFact[],
  today: ISODate,
  window: DateRange,
  prev: DateRange | null,
): TermFigures {
  const term = periodStats(scale, facts, { from: window.from, to: minDate(window.to, today) });
  const prevAverage = prev ? periodStats(scale, facts, prev).average : null;
  const recent = lastDays(today);
  const month = periodStats(scale, facts, recent);
  const before = periodStats(scale, facts, windowBefore(recent)).average;
  const early = term.count < EARLY_MARKS;
  return {
    average: term.average,
    count: term.count,
    early,
    prevAverage,
    verdict: early ? null : verdictOf(scale, term.average, prevAverage),
    month: { average: month.average, count: month.count, before, verdict: verdictOf(scale, month.average, before) },
  };
}

// ---------------------------------------------------------------------------------------------------------- finals

const DOWN_ROWS = 3;
const UP_ROWS = 2;

/** Whether the scale's final rule can be computed at all ('teacher-decides', 'unknown' cannot) */
export function canProject(scale: GradingScale): boolean {
  return projectFinal(scale, scale.min) != null;
}

/** "If the next one is `when` or worse (better), the final becomes `final`" */
export interface EdgeStep {
  when: number;
  final: number;
}

export interface Edge {
  projected: number;
  down: EdgeStep | null;
  up: EdgeStep | null;
  /** How far the average is from the edge below and above (scale values): the closest rows come first */
  toDown: number;
  toUp: number;
}

/** The final one step better than `v`, inside the scale */
function stepBetter(scale: GradingScale, v: number): number | null {
  const next = roundHalfUp(v + (scale.higherIsBetter ? scale.step : -scale.step), 6);
  return next < scale.min - EPS || next > scale.max + EPS ? null : next;
}

/**
 * On the edge (design.md 5.2): the best next mark that still lowers the rounded final and the worst one that already
 * raises it. A drop that only a mark in the critical band would cause is not realistic and is left out. null with fewer
 * than PROJECT_MIN_MARKS marks, or when the scale's final or averaging is not a plain calculation.
 */
export function nextMarkEdge(scale: GradingScale, sum: number, count: number): Edge | null {
  if (count < PROJECT_MIN_MARKS || scale.averaging.method !== 'arithmetic') return null;
  const avgOf = (s: number, n: number) => roundHalfUp(s / n, scale.averaging.decimals);
  const average = avgOf(sum, count);
  const projected = projectFinal(scale, average);
  if (projected == null) return null;
  const finalIf = (v: number) => projectFinal(scale, avgOf(sum + v, count + 1))!;
  const values = scaleValues(scale);
  const worse = values.filter((v) => compare(scale, finalIf(v), projected) < 0);
  const better = values.filter((v) => compare(scale, finalIf(v), projected) > 0);
  // the best of the marks that drop it, the worst of the marks that raise it
  const downAt = worse.length ? worse.reduce((a, b) => (compare(scale, b, a) > 0 ? b : a)) : null;
  const upAt = better.length ? better.reduce((a, b) => (compare(scale, b, a) < 0 ? b : a)) : null;
  const need = neededAverage(scale, projected);
  const up = stepBetter(scale, projected);
  const needUp = up == null ? null : neededAverage(scale, up);
  return {
    projected,
    down: downAt != null && bandOf(scale, downAt) !== 'critical' ? { when: downAt, final: finalIf(downAt) } : null,
    up: upAt != null ? { when: upAt, final: finalIf(upAt) } : null,
    toDown: need == null ? Infinity : Math.abs(clean(average - need)),
    toUp: needUp == null ? Infinity : Math.abs(clean(needUp - average)),
  };
}

export type LevelCounts = Record<BandRole, number>;

/** Finals per level of the scale: the parts of a finals bar */
export function levelCounts(scale: GradingScale, values: readonly number[]): LevelCounts {
  const out: LevelCounts = { critical: 0, low: 0, good: 0, top: 0 };
  for (const v of values) {
    const b = bandOf(scale, v);
    if (b) out[b]++;
  }
  return out;
}

/** One subject as the finals card sees it */
export interface FinalsSubject {
  subjectId: string;
  /** The final its marks point to; null under PROJECT_MIN_MARKS or when the rule cannot be computed */
  projected: number | null;
  /** The teacher's final, once posted (numeric) */
  posted: number | null;
  /** "As it came out" (home.finals.*): the projection on the day the final was first seen, kept with the final */
  expected: number | null;
  edge: Pick<Edge, 'down' | 'up' | 'toDown' | 'toUp'> | null;
}

export type FinalsPhase = 'forecast' | 'posting' | 'posted';

export interface EdgeRow extends EdgeStep {
  subjectId: string;
  from: number;
}

export interface FinalsCard {
  /** forecast: nothing posted yet; posting: some posted; posted: every subject in the card has its final */
  phase: FinalsPhase;
  /** Subjects in the card: a posted final or a projection */
  count: number;
  postedCount: number;
  /** Posted and projected finals together, per level */
  now: LevelCounts;
  /** Solid parts of the bar while finals are being posted */
  nowPosted: LevelCounts;
  /** Striped parts: still a projection */
  nowProjected: LevelCounts;
  /** The previous term's posted finals (or last year's annual marks); null when Marksy does not have them */
  prev: LevelCounts | null;
  /** The mean of the finals now against the mean of `prev` (VERDICT.finals) */
  verdict: Verdict | null;
  /** The shift in words (home.finals.shift.*): subjects more or fewer in the top level, and below the good level */
  shift: { top: number; low: number } | null;
  /** Posted finals that differ from "as it came out", and how many came out as expected */
  differs: { subjectId: string; expected: number; posted: number }[];
  asExpected: number;
  /** Whether any posted final has "as it came out" to compare with */
  hasExpected: boolean;
  /** Unposted subjects on the edge: at most three down, two up, the closest first */
  down: EdgeRow[];
  up: EdgeRow[];
}

const mean = (vs: readonly number[]) => (vs.length ? clean(vs.reduce((a, b) => a + b, 0) / vs.length) : null);

/**
 * The finals card (design.md 5.2): what the term is heading to, against the previous term's posted finals. With a
 * final rule that cannot be computed, `subjects` carry no projections and the card holds posted finals only. null when
 * no subject has either.
 */
export function finalsCard(
  scale: GradingScale,
  subjects: readonly FinalsSubject[],
  prevFinals: readonly number[] | null,
): FinalsCard | null {
  const shown = subjects.filter((s) => s.posted != null || s.projected != null);
  if (!shown.length) return null;
  const posted = shown.filter((s) => s.posted != null);
  const open = shown.filter((s) => s.posted == null);
  const phase: FinalsPhase = !posted.length ? 'forecast' : open.length ? 'posting' : 'posted';
  const nowValues = shown.map((s) => (s.posted ?? s.projected)!);
  const now = levelCounts(scale, nowValues);
  const prev = prevFinals && prevFinals.length ? levelCounts(scale, prevFinals) : null;
  const bands = activeBands(scale);
  const top = bands.at(-1)!;
  const lowRoles = bands.filter((b) => b === 'critical' || b === 'low');
  const lowOf = (c: LevelCounts) => lowRoles.reduce((a, r) => a + c[r], 0);
  const withExpected = posted.filter((s) => s.expected != null);
  const differs = withExpected
    .filter((s) => compare(scale, s.posted!, s.expected!) !== 0)
    .map((s) => ({ subjectId: s.subjectId, expected: s.expected!, posted: s.posted! }));
  const rows = (dir: 'down' | 'up') =>
    open
      .filter((s) => s.edge?.[dir] && s.projected != null)
      .sort((a, b) => (dir === 'down' ? a.edge!.toDown - b.edge!.toDown : a.edge!.toUp - b.edge!.toUp))
      .slice(0, dir === 'down' ? DOWN_ROWS : UP_ROWS)
      .map((s) => ({ subjectId: s.subjectId, from: s.projected!, ...s.edge![dir]! }));
  return {
    phase,
    count: shown.length,
    postedCount: posted.length,
    now,
    nowPosted: levelCounts(
      scale,
      posted.map((s) => s.posted!),
    ),
    nowProjected: levelCounts(
      scale,
      open.map((s) => s.projected!),
    ),
    prev,
    verdict: prev ? verdictOf(scale, mean(nowValues), mean(prevFinals!), VERDICT.finals) : null,
    shift: prev ? { top: now[top] - prev[top], low: lowOf(now) - lowOf(prev) } : null,
    differs,
    asExpected: withExpected.length - differs.length,
    hasExpected: withExpected.length > 0,
    down: phase === 'posted' ? [] : rows('down'),
    up: phase === 'posted' ? [] : rows('up'),
  };
}

/** One subject of the term: its finals-card entry from the term's marks so far and the teacher's final */
export function termSubject(
  scale: GradingScale,
  subjectId: string,
  marks: readonly Weighted[],
  posted: number | null,
  expected: number | null,
): FinalsSubject {
  const values = marks.flatMap((m) => m.values);
  const sum = values.reduce((a, b) => a + b, 0);
  const edge = nextMarkEdge(scale, sum, values.length);
  return {
    subjectId,
    projected: edge?.projected ?? projectedOf(scale, marks),
    posted,
    expected,
    edge: posted == null ? edge : null,
  };
}

/** The projected final of a term's marks (PROJECT_MIN_MARKS or more), whatever the averaging */
export function projectedOf(scale: GradingScale, marks: readonly Weighted[]): number | null {
  const count = marks.reduce((n, m) => n + m.values.length, 0);
  return count >= PROJECT_MIN_MARKS ? projectFinal(scale, average(scale, marks)) : null;
}

// ---------------------------------------------------------------------------------------------------- the year finals

/**
 * The annual mark as it stands in the last term: the year per scale.yearRule from every term's final (posted, or
 * projected for the current term), rounded by the final rule. null when the rules are not a calculation.
 */
export function projectedAnnual(scale: GradingScale, terms: readonly YearTerm[], marks: readonly Weighted[]) {
  const y = projectYear(scale, terms, marks);
  return y.value == null ? null : projectFinal(scale, y.value);
}

/**
 * "Decided by the last term" (home.finals.decides.*): the best final of the current term that still lowers the annual
 * mark and the worst one that raises it, the other terms as they are. A drop that only a critical final would cause is
 * left out; null when the year rule does not depend on term finals.
 */
export function termDecides(
  scale: GradingScale,
  otherTerms: readonly number[],
  projected: number,
): Pick<Edge, 'down' | 'up' | 'toDown' | 'toUp'> | null {
  if (scale.yearRule !== 'mean-of-term-finals' && scale.yearRule !== 'last-term') return null;
  const annualIf = (v: number) => {
    const y = estimateYear(scale, [...otherTerms, v], []);
    return y == null ? null : projectFinal(scale, y);
  };
  const base = annualIf(projected);
  if (base == null) return null;
  const values = scaleValues(scale);
  const worse = values.filter((v) => compare(scale, v, projected) < 0 && compare(scale, annualIf(v)!, base) < 0);
  const better = values.filter((v) => compare(scale, v, projected) > 0 && compare(scale, annualIf(v)!, base) > 0);
  const downAt = worse.length ? worse.reduce((a, b) => (compare(scale, b, a) > 0 ? b : a)) : null;
  const upAt = better.length ? better.reduce((a, b) => (compare(scale, b, a) < 0 ? b : a)) : null;
  if (downAt == null && upAt == null) return null;
  return {
    down: downAt != null && bandOf(scale, downAt) !== 'critical' ? { when: downAt, final: annualIf(downAt)! } : null,
    up: upAt != null ? { when: upAt, final: annualIf(upAt)! } : null,
    toDown: downAt == null ? Infinity : Math.abs(clean(projected - downAt)),
    toUp: upAt == null ? Infinity : Math.abs(clean(upAt - projected)),
  };
}

// --------------------------------------------------------------------------------------------- what changed this month

const MONTH_ROWS = 3;

export interface MonthChange {
  subjectId: string;
  average: number;
  before: number;
  verdict: Verdict;
  /** The move in the scale's good direction: positive is better */
  delta: number;
}

/**
 * "What changed this month" (home.month.*): each subject's last 28 days against the 28 before, on at least
 * MONTH_MIN_MARKS marks, by VERDICT.month. At most three that dropped (the biggest first) and three that rose.
 */
export function monthChanges(
  scale: GradingScale,
  facts: readonly MarkFact[],
  today: ISODate,
  subjectIds: readonly string[],
): { down: MonthChange[]; up: MonthChange[] } {
  const recent = lastDays(today);
  const before = windowBefore(recent);
  const rows: MonthChange[] = [];
  for (const id of subjectIds) {
    const own = facts.filter((f) => f.subjectId === id);
    const r = periodStats(scale, own, recent);
    if (r.count < MONTH_MIN_MARKS) continue;
    const b = periodStats(scale, own, before).average;
    const verdict = verdictOf(scale, r.average, b, VERDICT.month);
    if (!verdict || verdict.tone === 'same') continue;
    const raw = clean(r.average! - b!);
    rows.push({ subjectId: id, average: r.average!, before: b!, verdict, delta: scale.higherIsBetter ? raw : -raw });
  }
  return {
    down: rows
      .filter((x) => x.verdict.tone === 'worse')
      .sort((a, b) => a.delta - b.delta)
      .slice(0, MONTH_ROWS),
    up: rows
      .filter((x) => x.verdict.tone === 'better')
      .sort((a, b) => b.delta - a.delta)
      .slice(0, MONTH_ROWS),
  };
}
