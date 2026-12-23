import { describe, expect, it } from 'vitest';
import { by10 } from '../grading/scales/by-10';
import { de16 } from '../grading/scales/de-1-6';
import type { GradingScale } from '../grading/types';
import type { MarkFact } from '../marks/stats';
import {
  EARLY_MARKS,
  canProject,
  finalsCard,
  homeWindow,
  lastDays,
  levelCounts,
  monthChanges,
  nextMarkEdge,
  projectedAnnual,
  termDecides,
  termFigures,
  termSubject,
  verdictOf,
  windowBefore,
} from './home';
import type { FinalsSubject, HomeCalendar } from './home';

// Home without a period (docs/design.md 5.2, ux-principles D68): the rules every block of the screen shares.

const mark = (date: string, v: number, subjectId = 'math'): MarkFact => ({ date, subjectId, values: [v] });
const marks = (subjectId: string, from: string, values: number[]): MarkFact[] =>
  values.map((v, i) => {
    const d = new Date(`${from}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return mark(d.toISOString().slice(0, 10), v, subjectId);
  });

describe('verdictOf: one rule, in scale units', () => {
  it('by-10: under 0.3 as before, under 0.6 a little, else better or worse', () => {
    expect(verdictOf(by10, 8.0, 7.8)).toEqual({ tone: 'same', arrow: 'flat', slight: false });
    expect(verdictOf(by10, 8.0, 7.7)).toEqual({ tone: 'better', arrow: 'up', slight: true });
    expect(verdictOf(by10, 8.0, 7.4)).toEqual({ tone: 'better', arrow: 'up', slight: false });
    expect(verdictOf(by10, 7.0, 7.5)).toEqual({ tone: 'worse', arrow: 'down', slight: true });
    expect(verdictOf(by10, 6.9, 7.5)).toEqual({ tone: 'worse', arrow: 'down', slight: false });
  });

  it('a scale where 1 is best: a falling average is better, with a down arrow', () => {
    // one by-10 point is 5/9 on 1 to 6: 0.3 units is 0.17, 0.6 units is 0.33
    expect(verdictOf(de16, 2.0, 2.1)).toMatchObject({ tone: 'same' });
    expect(verdictOf(de16, 2.0, 2.3)).toEqual({ tone: 'better', arrow: 'down', slight: true });
    expect(verdictOf(de16, 2.0, 2.5)).toEqual({ tone: 'better', arrow: 'down', slight: false });
    expect(verdictOf(de16, 3.0, 2.5)).toEqual({ tone: 'worse', arrow: 'up', slight: false });
  });

  it('nothing to compare with is no verdict, never "as before"', () => {
    expect(verdictOf(by10, 8, null)).toBeNull();
    expect(verdictOf(by10, null, 8)).toBeNull();
  });

  it('takes its own threshold: the finals card and the month card', () => {
    expect(verdictOf(by10, 8.1, 8.0, 0.15)).toMatchObject({ tone: 'same' });
    expect(verdictOf(by10, 8.2, 8.0, 0.15)).toMatchObject({ tone: 'better', slight: true });
    expect(verdictOf(by10, 7.6, 8.0, 0.5)).toMatchObject({ tone: 'same' });
    expect(verdictOf(by10, 7.5, 8.0, 0.5)).toMatchObject({ tone: 'worse', slight: true });
  });
});

const quarters: HomeCalendar = {
  today: '2026-10-21',
  schoolYear: { from: '2026-09-01', to: '2027-05-31' },
  terms: [
    { id: 'q1', start: '2026-09-01', end: '2026-10-30' },
    { id: 'q2', start: '2026-11-09', end: '2026-12-24' },
    { id: 'q3', start: '2027-01-12', end: '2027-03-20' },
    { id: 'q4', start: '2027-03-30', end: '2027-05-31' },
  ],
  holidays: [
    { start: '2026-10-31', end: '2026-11-08' },
    { start: '2026-10-26', end: '2026-10-26' },
  ],
  weekend: [6, 0],
};

describe('homeWindow: the term Home talks about', () => {
  it('the running term: its week of all weeks, and school days left without weekends and holidays', () => {
    const w = homeWindow(quarters)!;
    expect(w).toMatchObject({ kind: 'term', index: 0, from: '2026-09-01', to: '2026-10-30', ended: false });
    expect(w.weeks).toBe(9);
    expect(w.week).toBe(8);
    // Thu 22, Fri 23, Mon 26 is a holiday, Tue 27 to Fri 30
    expect(w.daysLeft).toBe(6);
  });

  it('between terms: the term that just ended, until the next one starts', () => {
    expect(homeWindow({ ...quarters, today: '2026-11-03' })).toMatchObject({
      index: 0,
      ended: true,
      daysLeft: 0,
      week: 9,
    });
    expect(homeWindow({ ...quarters, today: '2026-11-09' })).toMatchObject({ index: 1, ended: false, week: 1 });
  });

  it('before the first term there is nothing to say', () => {
    expect(homeWindow({ ...quarters, today: '2026-08-25' })).toBeNull();
  });

  it('a school without terms: the school year', () => {
    const w = homeWindow({ ...quarters, terms: [] })!;
    expect(w).toMatchObject({ kind: 'year', index: null, from: '2026-09-01', to: '2027-05-31', ended: false });
  });

  it('the month is the last 28 days and the 28 before', () => {
    const r = lastDays('2026-10-21');
    expect(r).toEqual({ from: '2026-09-24', to: '2026-10-21' });
    expect(windowBefore(r)).toEqual({ from: '2026-08-27', to: '2026-09-23' });
  });
});

describe('termFigures: the two tiles', () => {
  const term = { from: '2026-09-01', to: '2026-10-30' };
  const prev = { from: '2026-03-30', to: '2026-05-31' };
  const facts = [
    ...marks('math', '2026-04-01', [7, 7, 8, 7, 8]),
    ...marks('math', '2026-09-01', [8, 8, 9, 8]),
    ...marks('math', '2026-09-26', [9, 9, 8, 9, 9, 8]),
  ];

  it('the term so far against the previous term, the last 28 days against the 28 before', () => {
    const f = termFigures(by10, facts, '2026-10-21', term, prev);
    expect(f.count).toBe(10);
    expect(f.early).toBe(false);
    expect(f.average).toBe(8.5);
    expect(f.prevAverage).toBe(7.4);
    expect(f.verdict).toMatchObject({ tone: 'better', slight: false });
    expect(f.month.average).toBe(8.7);
    expect(f.month.before).toBe(8.3);
    expect(f.month.verdict).toMatchObject({ tone: 'better', slight: true });
  });

  it(`under ${EARLY_MARKS} marks it is too early: no verdict on the term`, () => {
    const f = termFigures(by10, facts.slice(0, 9), '2026-10-21', term, prev);
    expect(f.count).toBe(4);
    expect(f.early).toBe(true);
    expect(f.verdict).toBeNull();
    expect(f.prevAverage).toBe(7.4);
  });

  it('the first term without last year: nothing to compare with', () => {
    const f = termFigures(by10, facts, '2026-10-21', term, null);
    expect(f.prevAverage).toBeNull();
    expect(f.verdict).toBeNull();
  });

  it('marks after today do not count yet', () => {
    const f = termFigures(by10, [...facts, mark('2026-10-28', 1)], '2026-10-21', term, prev);
    expect(f.count).toBe(10);
  });
});

const sumOf = (vs: number[]) => vs.reduce((a, b) => a + b, 0);

describe('nextMarkEdge: what the next mark does to the rounded final', () => {
  it('the best next mark that lowers it, the worst that raises it', () => {
    // 8, 9, 8: 8.3 rounds to 8; a 9 makes 8.5 (9), a 4 would make 7.3 but 4 is critical
    expect(nextMarkEdge(by10, sumOf([8, 9, 8]), 3)).toMatchObject({
      projected: 8,
      down: null,
      up: { when: 9, final: 9 },
    });
    // 8, 8, 8, 7: 7.8 rounds to 8; a 6 makes 7.4 (7), nothing raises it to 9
    expect(nextMarkEdge(by10, sumOf([8, 8, 8, 7]), 4)).toMatchObject({
      projected: 8,
      down: { when: 6, final: 7 },
      up: null,
    });
  });

  it('a drop that only a critical mark would cause is not shown', () => {
    expect(nextMarkEdge(by10, sumOf([8, 8, 8, 8, 8, 8, 8, 7]), 8)!.down).toBeNull();
  });

  it(`needs ${3} marks`, () => {
    expect(nextMarkEdge(by10, 16, 2)).toBeNull();
  });

  it('on a scale where 1 is best the worse next mark is a higher number', () => {
    // 2, 2, 3: 2.3 rounds to 2; a 4 makes 2.75 -> 2.8 (3)
    expect(nextMarkEdge(de16, 7, 3)).toMatchObject({ projected: 2, down: { when: 4, final: 3 } });
  });

  it('nothing to project when the teacher decides', () => {
    const teacher: GradingScale = { ...by10, finalRule: 'teacher-decides' };
    expect(canProject(teacher)).toBe(false);
    expect(nextMarkEdge(teacher, 24, 3)).toBeNull();
    expect(termSubject(teacher, 'x', [{ values: [8, 8, 8] }], null, null).projected).toBeNull();
  });
});

const subject = (id: string, values: number[], posted: number | null = null, expected: number | null = null) =>
  termSubject(
    by10,
    id,
    values.map((v) => ({ values: [v] })),
    posted,
    expected,
  );

describe('finalsCard: the three states', () => {
  const prevFinals = [9, 9, 8, 8, 8, 7];

  it('before any final: a forecast of subjects with 3 marks, against the previous term', () => {
    const subjects = [
      subject('a', [9, 9, 10]),
      subject('b', [8, 9, 8]),
      subject('c', [8, 8, 8, 7]),
      subject('d', [7, 7, 6]),
      subject('e', [8, 8]),
    ];
    const card = finalsCard(by10, subjects, prevFinals)!;
    expect(card.phase).toBe('forecast');
    expect(card.count).toBe(4);
    expect(card.now).toEqual({ critical: 0, low: 0, good: 3, top: 1 });
    expect(card.prev).toEqual({ critical: 0, low: 0, good: 4, top: 2 });
    // the mean of the finals, 8.0 against 8.17: a little worse at 0.15
    expect(card.verdict).toMatchObject({ tone: 'worse', slight: true });
    expect(card.shift).toEqual({ top: -1, low: 0 });
    // d is 0.2 above its edge, c 0.3, a 0.8; b drops only with a critical mark
    expect(card.down.map((r) => r.subjectId)).toEqual(['d', 'c', 'a']);
    expect(card.down[0]).toMatchObject({ from: 7, when: 5, final: 6 });
    // a and b are both 0.2 below the next final; d is 0.8 below
    expect(card.up.map((r) => r.subjectId)).toEqual(['a', 'b']);
    expect(card.up[1]).toMatchObject({ from: 8, when: 9, final: 9 });
  });

  it('edge rows: at most three down and two up, the closest to the boundary first', () => {
    const subjects = [
      subject('far', [9, 9, 10]), // 9.3: 0.8 above 8.5
      subject('near', [8, 7, 8]), // 7.7: 0.2 above
      subject('nearest', [8, 8, 8, 7, 7, 7, 7, 8, 8, 8]), // 7.6: 0.1 above
      subject('mid', [8, 8, 7, 8]), // 7.8: 0.3 above
    ];
    const card = finalsCard(by10, subjects, null)!;
    expect(card.down.map((r) => r.subjectId)).toEqual(['nearest', 'near', 'mid']);
    expect(card.prev).toBeNull();
    expect(card.verdict).toBeNull();
  });

  it('while finals are posted: solid and striped parts, finals that differ, edges only for the rest', () => {
    const subjects = [subject('a', [9, 9, 10], 9, 9), subject('b', [8, 8, 8], 7, 8), subject('c', [8, 8, 8, 7])];
    const card = finalsCard(by10, subjects, prevFinals)!;
    expect(card.phase).toBe('posting');
    expect(card.postedCount).toBe(2);
    expect(card.nowPosted).toEqual({ critical: 0, low: 0, good: 1, top: 1 });
    expect(card.nowProjected).toEqual({ critical: 0, low: 0, good: 1, top: 0 });
    expect(card.differs).toEqual([{ subjectId: 'b', expected: 8, posted: 7 }]);
    expect(card.asExpected).toBe(1);
    expect(card.down.map((r) => r.subjectId)).toEqual(['c']);
  });

  it('all posted: no edge rows, the verdict on posted finals', () => {
    const subjects = [subject('a', [9, 9, 10], 9, 9), subject('b', [8, 8, 8], 7, 8)];
    const card = finalsCard(by10, subjects, prevFinals)!;
    expect(card.phase).toBe('posted');
    expect(card.down).toEqual([]);
    expect(card.up).toEqual([]);
    expect(card.verdict).toMatchObject({ tone: 'worse', slight: true });
  });

  it('a final rule that cannot be computed: posted finals only, nothing to compare with "as it came out"', () => {
    const teacher: GradingScale = { ...by10, finalRule: 'teacher-decides' };
    const s = (id: string, posted: number | null): FinalsSubject =>
      termSubject(teacher, id, [{ values: [8, 8, 8] }], posted, null);
    expect(finalsCard(teacher, [s('a', null), s('b', null)], prevFinals)).toBeNull();
    const card = finalsCard(teacher, [s('a', 8), s('b', null)], prevFinals)!;
    expect(card.phase).toBe('posted');
    expect(card.count).toBe(1);
    expect(card.hasExpected).toBe(false);
  });

  it('levels follow the scale', () => {
    expect(levelCounts(de16, [1, 2, 3, 4, 6])).toEqual({ critical: 1, low: 1, good: 2, top: 1 });
  });
});

describe('the year in the last term', () => {
  it('the annual mark from the posted terms and the current term projected', () => {
    expect(
      projectedAnnual(
        by10,
        [
          { posted: 8, average: null },
          { posted: 9, average: null },
          { posted: 8, average: null },
          { posted: null, average: 7.7 },
        ],
        [],
      ),
    ).toBe(8);
  });

  it('decided by the last term: the term final that moves the annual mark', () => {
    // 8, 8, 8 and 8 now: a 5 makes 7.3 (7), a 10 makes 8.5 (9)
    expect(termDecides(by10, [8, 8, 8], 8)).toMatchObject({ down: { when: 5, final: 7 }, up: { when: 10, final: 9 } });
    // a year rule that does not use the terms has nothing to decide
    expect(termDecides({ ...by10, yearRule: 'mean-of-all-marks' }, [8, 8, 8], 8)).toBeNull();
  });
});

describe('monthChanges: what moved this month', () => {
  const today = '2026-10-21';
  it('per subject, 28 days against 28, at least 2 marks, threshold 0.5', () => {
    const facts = [
      ...marks('down', '2026-09-01', [9, 9]),
      ...marks('down', '2026-10-01', [7, 8]),
      ...marks('small', '2026-09-01', [8, 8]),
      ...marks('small', '2026-10-01', [8, 7]), // 7.5 against 8: exactly 0.5
      ...marks('noise', '2026-09-01', [8, 8]),
      ...marks('noise', '2026-10-01', [8, 7, 8, 8, 8]), // 7.8: 0.2
      ...marks('one', '2026-09-01', [9]),
      ...marks('one', '2026-10-01', [5]), // one mark is not enough
      ...marks('up', '2026-09-01', [6, 6]),
      ...marks('up', '2026-10-01', [8, 9]),
    ];
    const m = monthChanges(by10, facts, today, ['down', 'small', 'noise', 'one', 'up']);
    expect(m.down.map((x) => x.subjectId)).toEqual(['down', 'small']);
    expect(m.down[0]).toMatchObject({ average: 7.5, before: 9, verdict: { tone: 'worse', slight: false } });
    expect(m.down[1]!.verdict.slight).toBe(true);
    expect(m.up.map((x) => x.subjectId)).toEqual(['up']);
  });

  it('at most three each, the biggest first', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const facts = ids.flatMap((id, i) => [
      ...marks(id, '2026-09-01', [9, 9]),
      ...marks(id, '2026-10-01', [8 - i, 8 - i]),
    ]);
    expect(monthChanges(by10, facts, today, ids).down.map((x) => x.subjectId)).toEqual(['d', 'c', 'b']);
  });
});
