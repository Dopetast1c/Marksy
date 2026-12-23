import { isWorseThan, markBand } from '../grading/scale';
import type { BandRole, GradingScale } from '../grading/types';

// Notification rules (docs/design.md 11): what a rule's condition says about one mark. The values and the band come
// from the student's scale, never from numbers in code; "worse" is the scale's own direction (a 1 is the best mark on
// some scales).

export type MarkCondition =
  { dir: 'any' } | { dir: 'worse' | 'notWorse'; value: number } | { dir: 'band'; band: BandRole };

/** Reads a stored condition; anything it does not understand is "any mark" */
export function markCondition(raw: Record<string, unknown>): MarkCondition {
  const dir = raw.dir;
  if ((dir === 'worse' || dir === 'notWorse') && typeof raw.value === 'number') return { dir, value: raw.value };
  if (dir === 'band' && typeof raw.band === 'string') return { dir, band: raw.band as BandRole };
  return { dir: 'any' };
}

/**
 * Whether a mark with these values passes the condition. A mark without numbers (a pass, an exemption) passes only
 * "any"; a mark of several numbers (7/9) is worse than a value when any of its numbers is, and not worse only when
 * none is; its band is its chip's, the band of its worst number.
 */
export function markMatches(scale: GradingScale, values: readonly number[], condition: MarkCondition): boolean {
  if (condition.dir === 'any') return true;
  if (!values.length) return false;
  if (condition.dir === 'band') return markBand(scale, values) === condition.band;
  const { value } = condition;
  return condition.dir === 'worse'
    ? values.some((v) => isWorseThan(scale, v, value))
    : values.every((v) => !isWorseThan(scale, v, value));
}
