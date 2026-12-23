import { describe, expect, it } from 'vitest';
import { by10 } from '../grading/scales/by-10';
import { de16 } from '../grading/scales/de-1-6';
import { markCondition, markMatches } from './rules';

describe('a notification rule’s condition on one mark (design.md 11)', () => {
  it('reads what is stored, and anything else as "any mark"', () => {
    expect(markCondition({ dir: 'worse', value: 5 })).toEqual({ dir: 'worse', value: 5 });
    expect(markCondition({ dir: 'band', band: 'top' })).toEqual({ dir: 'band', band: 'top' });
    expect(markCondition({ dir: 'worse' })).toEqual({ dir: 'any' });
    expect(markCondition({})).toEqual({ dir: 'any' });
  });

  it('worse and not worse follow the scale’s direction', () => {
    expect(markMatches(by10, [3], { dir: 'worse', value: 5 })).toBe(true);
    expect(markMatches(by10, [5], { dir: 'worse', value: 5 })).toBe(false);
    expect(markMatches(by10, [5], { dir: 'notWorse', value: 5 })).toBe(true);
    // on the German scale 1 is the best mark: a 5 is worse than a 4
    expect(markMatches(de16, [5], { dir: 'worse', value: 4 })).toBe(true);
    expect(markMatches(de16, [2], { dir: 'worse', value: 4 })).toBe(false);
  });

  it('a mark of several numbers: worse when any number is, not worse only when none is', () => {
    expect(markMatches(by10, [7, 4], { dir: 'worse', value: 5 })).toBe(true);
    expect(markMatches(by10, [7, 4], { dir: 'notWorse', value: 5 })).toBe(false);
    expect(markMatches(by10, [7, 9], { dir: 'notWorse', value: 5 })).toBe(true);
  });

  it('a band, as the mark’s chip shows it; a mark without numbers passes "any" only', () => {
    expect(markMatches(by10, [10], { dir: 'band', band: 'top' })).toBe(true);
    expect(markMatches(by10, [9, 6], { dir: 'band', band: 'top' })).toBe(false);
    expect(markMatches(by10, [], { dir: 'any' })).toBe(true);
    expect(markMatches(by10, [], { dir: 'worse', value: 5 })).toBe(false);
    expect(markMatches(by10, [], { dir: 'band', band: 'top' })).toBe(false);
  });
});
