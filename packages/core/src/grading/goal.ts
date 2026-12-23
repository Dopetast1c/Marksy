import { average, compare, scaleValues } from './scale';
import type { Weighted } from './scale';
import { clean, roundHalfUp } from './round';
import type { GradingScale } from './types';

// Finals and the goal calculator (docs/design.md 6.2). The final rule of a scale is an assumption until verified
// against real finals; rules that cannot be inverted ('teacher-decides', 'unknown') give null and the goal card hides.

const clamp = (scale: GradingScale, v: number) => Math.min(scale.max, Math.max(scale.min, v));
/** The smallest step an average is shown with: 0.1 on by-10. */
const shownStep = (scale: GradingScale) => 10 ** -scale.averaging.decimals;

/**
 * The term final the marks currently point to, per scale.finalRule. "Half up" means half toward the better mark,
 * so on de-1-6 (1 is best) 2.5 gives 2. null for rules that are not arithmetic.
 */
export function projectFinal(scale: GradingScale, avg: number | null): number | null {
  if (avg == null) return null;
  const s = scale.step;
  // work in "quality units": larger is better, whatever the direction
  const q = clean((scale.higherIsBetter ? avg : -avg) / s);
  let r: number;
  switch (scale.finalRule) {
    case 'round-half-up':
    case 'weighted-round':
      r = Math.floor(q + 0.5);
      break;
    case 'round-half-even': {
      const f = Math.floor(q);
      const diff = clean(q - f);
      r = diff > 0.5 ? f + 1 : diff < 0.5 ? f : f % 2 === 0 ? f : f + 1;
      break;
    }
    case 'floor':
      r = Math.floor(q);
      break;
    case 'ceil':
      r = Math.ceil(q);
      break;
    default:
      return null;
  }
  return clamp(scale, roundHalfUp((scale.higherIsBetter ? r : -r) * s, 6));
}

/**
 * The lowest average (in the scale's direction) that still gives `final`: 7.5 for an 8 on by-10, 2.5 for a 2 on
 * de-1-6. null when the final rule cannot be inverted.
 */
export function neededAverage(scale: GradingScale, final: number): number | null {
  const dir = scale.higherIsBetter ? 1 : -1;
  switch (scale.finalRule) {
    case 'round-half-up':
    case 'round-half-even':
    case 'weighted-round':
      return roundHalfUp(final - (dir * scale.step) / 2, 6);
    case 'floor':
      return final;
    case 'ceil':
      return roundHalfUp(final - dir * (scale.step - shownStep(scale)), 6);
    default:
      return null;
  }
}

/** Has the average reached the needed one? */
export function reachedAverage(scale: GradingScale, avg: number, need: number): boolean {
  return compare(scale, avg, need) >= 0;
}

export interface PlanOption {
  /** The mark value */
  value: number;
  /** How many marks of that value */
  count: number;
}

/**
 * The fewest marks of each value that lift the average to `need`, best values first: "2 × 9 or 1 × 10 more" (goal.short).
 * Options needing more than `maxCount` marks are dropped as unrealistic.
 */
export function targetPlan(scale: GradingScale, sum: number, count: number, need: number, maxCount = 12): PlanOption[] {
  const out: PlanOption[] = [];
  const better = scaleValues(scale)
    .filter((v) => compare(scale, v, need) > 0)
    .sort((a, b) => compare(scale, b, a));
  for (const value of better) {
    const n = Math.ceil(clean((need * count - sum) / (value - need)));
    if (n > 0 && n <= maxCount) out.push({ value, count: n });
  }
  return out;
}

/** The worst next mark that keeps the average at `need`: "to keep it, the next mark no lower than 7" (goal.reachedSub, goal.keepHigher). */
export function keepMark(scale: GradingScale, need: number, sum: number, count: number): number {
  const raw = clean((need * (count + 1) - sum) / scale.step);
  const v = (scale.higherIsBetter ? Math.ceil(raw) : Math.floor(raw)) * scale.step;
  return clamp(scale, roundHalfUp(v, 6));
}

export interface GoalStatus {
  target: number;
  /** The final the current marks point to */
  projected: number | null;
  /** The average needed for the target */
  need: number;
  reached: boolean;
  /** When not reached: the options to get there (may be empty when out of reach for now) */
  plan: PlanOption[];
  /** When reached: the worst next mark that keeps it */
  keep: number | null;
}

/** The goal a subject starts with until the family picks one (design.md 5.4): the scale's middle goal, 8 on by-10 */
export function defaultGoal(scale: GradingScale): number | null {
  const t = scale.goalTargets;
  return t.length ? t[Math.min(1, t.length - 1)]! : null;
}

/** The goal card's numbers for a subject's term (docs/design.md 6.2); null when the scale's final rule is not arithmetic. */
export function marksNeeded(scale: GradingScale, sum: number, count: number, target: number): GoalStatus | null {
  const need = neededAverage(scale, target);
  if (need == null) return null;
  const avg = count ? roundHalfUp(sum / count, scale.averaging.decimals) : null;
  const reached = avg != null && reachedAverage(scale, avg, need);
  return {
    target,
    projected: projectFinal(scale, avg),
    need,
    reached,
    plan: reached ? [] : targetPlan(scale, sum, count, need),
    keep: reached ? keepMark(scale, need, sum, count) : null,
  };
}

/** One term of the school year as the year projection sees it */
export interface YearTerm {
  /** The teacher's final, once posted */
  posted: number | null;
  /** The term's average so far (all its marks); null when it has none yet */
  average: number | null;
}

export interface YearProjection {
  /** The year value per scale.yearRule; null when no term goes in or the rule is not arithmetic */
  value: number | null;
  /**
   * Per input term, in order: what went into the year. A posted final as posted; without one, the final the term's
   * marks point to (projectFinal, 7.6 -> 8 on by-10), marked projected; null for a term with no marks yet.
   */
  terms: { value: number | null; projected: boolean }[];
  /** Some term went in as a forecast, so the year value is one too */
  projected: boolean;
}

/**
 * The year as it stands (docs/design.md 6.2): every term of the year that has a final or marks. A posted final counts
 * as posted; a term without one (the running term, or a finished term still waiting for its final) counts with the
 * final its average rounds to by scale.finalRule, never with the raw average; a term with no marks is left out. With a
 * final rule that is not arithmetic ('teacher-decides', 'unknown') nothing is projected: only posted finals go in, as
 * for the goal card. Works the same for two, three or four terms.
 */
export function projectYear(
  scale: GradingScale,
  terms: readonly YearTerm[],
  marks: readonly Weighted[],
): YearProjection {
  const used = terms.map((t) => {
    if (t.posted != null) return { value: t.posted, projected: false };
    const p = projectFinal(scale, t.average);
    return p == null ? { value: null, projected: false } : { value: p, projected: true };
  });
  const values = used.map((u) => u.value).filter((v): v is number => v != null);
  // a rule over marks still needs a term that goes in first: the year value is never a guess from nothing
  const value = values.length ? estimateYear(scale, values, marks) : null;
  return { value, terms: used, projected: value != null && used.some((u) => u.projected) };
}

/**
 * The year value shown in italics until the year final is posted, per scale.yearRule. by-10: the mean of the term
 * finals (posted or projected, see projectYear), never the mean of all marks.
 */
export function estimateYear(
  scale: GradingScale,
  termFinals: readonly number[],
  marks: readonly Weighted[],
): number | null {
  switch (scale.yearRule) {
    case 'mean-of-term-finals':
      return average(scale, [{ values: termFinals }]);
    case 'mean-of-all-marks':
      return average(scale, marks);
    case 'last-term':
      return termFinals.length ? termFinals[termFinals.length - 1]! : null;
    default:
      return null;
  }
}
