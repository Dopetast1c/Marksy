import { LEVEL_SHARE } from '../grading/home-rules';
import { activeBands } from '../grading/scale';
import type { BandRole, GradingScale } from '../grading/types';
import type { DateRange } from '../model/schemas';
import { verdictOf } from '../home/home';
import type { Verdict } from '../home/home';
import { periodStats } from './stats';
import type { MarkFact } from './stats';

// The summary card on Marks (docs/design.md 5.3a, ux-principles D69): the selected period against the previous one of
// the same kind. The average with the verdict Home uses, the marks of each level of the scale in both periods, and
// whether the best level and the lower levels took a larger or smaller share of the period. Pure: the server passes
// the marks the other filters leave (tags), never the level picked on the card itself.

export interface PeriodLevels {
  average: number | null;
  /** Numeric values (a double mark counts twice) */
  count: number;
  /** Values per level; the scale's inactive levels stay 0 */
  levels: Record<BandRole, number>;
}

export type ShareMove = 'more' | 'fewer' | null;

export interface LevelShift {
  /** The scale's best level, whose share is judged on its own ("fewer excellent marks") */
  topRole: BandRole;
  top: ShareMove;
  /** The scale's two lowest levels (critical and low where it has them), judged together ("more low and average") */
  lowRoles: BandRole[];
  low: ShareMove;
}

export interface MarksSummary extends PeriodLevels {
  /** The previous period of the same kind; null when there is none (the first week of the year) */
  prev: PeriodLevels | null;
  /** null when either period has no marks: "no marks before" (marks.summary.noneBefore) is not "as before" */
  verdict: Verdict | null;
  /** null when either period has no marks; both moves null: "about the same by level" (marks.summary.shift.same) */
  shift: LevelShift | null;
}

function levelsOf(scale: GradingScale, facts: readonly MarkFact[], range: DateRange): PeriodLevels {
  const s = periodStats(scale, facts, range);
  return { average: s.average, count: s.count, levels: s.bands };
}

function move(now: PeriodLevels, prev: PeriodLevels, roles: readonly BandRole[]): ShareMove {
  const share = (p: PeriodLevels) => roles.reduce((n, r) => n + p.levels[r], 0) / p.count;
  const d = share(now) - share(prev);
  if (Math.abs(d) < LEVEL_SHARE - 1e-9) return null;
  return d > 0 ? 'more' : 'fewer';
}

/** The card for `range`, against `prevRange` (null: there is no previous period of this kind) */
export function marksSummary(
  scale: GradingScale,
  facts: readonly MarkFact[],
  range: DateRange,
  prevRange: DateRange | null,
): MarksSummary {
  const now = levelsOf(scale, facts, range);
  const prev = prevRange ? levelsOf(scale, facts, prevRange) : null;
  const bands = activeBands(scale);
  const topRole = bands.at(-1)!;
  const lowRoles = bands.filter((r) => (r === 'critical' || r === 'low') && r !== topRole);
  const both = !!prev && now.count > 0 && prev.count > 0;
  return {
    ...now,
    prev,
    verdict: both ? verdictOf(scale, now.average, prev.average) : null,
    shift: both
      ? { topRole, top: move(now, prev, [topRole]), lowRoles, low: lowRoles.length ? move(now, prev, lowRoles) : null }
      : null,
  };
}
