import { describe, expect, it } from 'vitest';
import type { TermRow } from './context';
import { termOfDay } from './lesson-notes';

// The term a lesson's average is over (design.md 5.5, D65): the school's own, never assumed.

const term = (index: number, startDate: string, endDate: string, kind: TermRow['kind'] = 'trimester') =>
  ({ id: `t${index}`, index, kind, startDate, endDate, label: null, shortLabel: null }) as unknown as TermRow;

const TRIMESTERS = [
  term(2, '2026-12-01', '2027-02-28'),
  term(1, '2026-09-01', '2026-11-30'),
  term(3, '2027-03-01', '2027-05-31'),
];

describe('termOfDay', () => {
  it('the term that contains the day, whatever order the rows come in', () => {
    expect(termOfDay(TRIMESTERS, '2026-09-01')?.index).toBe(1);
    expect(termOfDay(TRIMESTERS, '2026-12-01')?.index).toBe(2);
    expect(termOfDay(TRIMESTERS, '2027-05-31')?.index).toBe(3);
  });

  it('a day in the holidays after a term belongs to that term; before the first, to none', () => {
    const halves = [term(1, '2026-09-01', '2026-12-24', 'semester'), term(2, '2027-01-11', '2027-05-31', 'semester')];
    expect(termOfDay(halves, '2027-01-04')?.index).toBe(1);
    expect(termOfDay(halves, '2026-08-31')).toBeNull();
  });

  it('a diary without terms: no term, the average is the school year’s', () => {
    expect(termOfDay([], '2026-10-15')).toBeNull();
  });
});
