import { describe, expect, it } from 'vitest';
import { by10, de16 } from '../grading/scales';
import type { MarkFact } from './stats';
import { marksSummary } from './summary';

// The summary card on Marks (docs/design.md 5.3a, D69): the period against the one before, by average and by level

const f = (date: string, ...values: number[]): MarkFact => ({ date, subjectId: 'alg', values });
const WEEK = { from: '2026-10-12', to: '2026-10-18' };
const LAST = { from: '2026-10-05', to: '2026-10-11' };

describe('marksSummary', () => {
  it('counts each level in both periods and judges the average as Home does', () => {
    const facts = [f('2026-10-06', 9), f('2026-10-07', 9), f('2026-10-08', 8), f('2026-10-13', 7), f('2026-10-14', 6)];
    const s = marksSummary(by10, facts, WEEK, LAST);
    expect(s).toMatchObject({ average: 6.5, count: 2, levels: { good: 1, low: 1, top: 0, critical: 0 } });
    expect(s.prev).toMatchObject({ count: 3, levels: { top: 2, good: 1 } });
    expect(s.verdict).toEqual({ tone: 'worse', arrow: 'down', slight: false });
  });

  it('judges a level by its share of the period, not by its count', () => {
    // last week 2 of 4 excellent (50 %), this week 3 of 8 (37.5 %): more excellent marks, but a smaller share
    const prev = [f('2026-10-05', 9), f('2026-10-06', 10), f('2026-10-07', 7), f('2026-10-08', 8)];
    const now = [9, 10, 9, 7, 7, 8, 8, 8].map((v, i) => f(`2026-10-1${2 + (i % 5)}`, v));
    const s = marksSummary(by10, [...prev, ...now], WEEK, LAST);
    expect(s.levels.top).toBeGreaterThan(s.prev!.levels.top);
    expect(s.shift).toMatchObject({ topRole: 'top', top: 'fewer', lowRoles: ['critical', 'low'], low: null });
  });

  it('a move under 5 points is no move: "about the same by level"', () => {
    // 1 of 5 excellent (20 %) against 4 of 21 (19 %)
    const prev = Array.from({ length: 21 }, (_, i) => f('2026-10-06', i < 4 ? 9 : 7));
    const now = [9, 7, 7, 7, 7].map((v) => f('2026-10-13', v));
    expect(marksSummary(by10, [...prev, ...now], WEEK, LAST).shift).toMatchObject({ top: null, low: null });
  });

  it('the lower levels together: more low and average marks', () => {
    const prev = [8, 8, 7, 7].map((v) => f('2026-10-06', v));
    const now = [8, 6, 5, 3].map((v) => f('2026-10-13', v));
    expect(marksSummary(by10, [...prev, ...now], WEEK, LAST).shift).toMatchObject({ top: null, low: 'more' });
  });

  it('a double mark counts twice', () => {
    expect(marksSummary(by10, [f('2026-10-13', 9, 8)], WEEK, null)).toMatchObject({
      count: 2,
      levels: { top: 1, good: 1 },
    });
  });

  it('no marks before: no verdict, no shift; no previous period at all: prev null', () => {
    const s = marksSummary(by10, [f('2026-10-13', 8)], WEEK, LAST);
    expect(s.prev).toMatchObject({ count: 0, average: null });
    expect(s.verdict).toBeNull();
    expect(s.shift).toBeNull();
    expect(marksSummary(by10, [f('2026-10-13', 8)], WEEK, null).prev).toBeNull();
  });

  it('a scale where 1 is best: 1 is the best level and a falling average is better', () => {
    const prev = [3, 3, 4].map((v) => f('2026-10-06', v));
    const now = [1, 1, 2].map((v) => f('2026-10-13', v));
    const s = marksSummary(de16, [...prev, ...now], WEEK, LAST);
    expect(s.levels.top).toBe(2);
    expect(s.verdict).toMatchObject({ tone: 'better', arrow: 'down' });
    expect(s.shift).toMatchObject({ top: 'more' });
  });
});
