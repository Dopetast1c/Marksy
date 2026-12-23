import { describe, expect, it } from 'vitest';
import { projectYear } from './goal';
import { getScale } from './resolve';
import { de16, pct100, ru5 } from './scales';

// The year as it stands (docs/design.md 6.2): posted finals as posted, a term without one by the final its average
// rounds to, a term without marks left out.

const by10 = getScale('by-10');
const posted = (v: number) => ({ posted: v, average: null });
const running = (a: number) => ({ posted: null, average: a });
const empty = { posted: null, average: null };

describe('projectYear', () => {
  it('posted finals only: their mean, nothing projected', () => {
    const y = projectYear(by10, [posted(8), posted(9), empty, empty], []);
    expect(y.value).toBe(8.5);
    expect(y.projected).toBe(false);
    expect(y.terms).toEqual([
      { value: 8, projected: false },
      { value: 9, projected: false },
      { value: null, projected: false },
      { value: null, projected: false },
    ]);
  });

  it('posted plus the running term: the running term counts with its rounded average, not the raw one', () => {
    const y = projectYear(by10, [posted(8), running(7.6), empty, empty], []);
    expect(y.terms[1]).toEqual({ value: 8, projected: true });
    // (8 + 8) / 2, not (8 + 7.6) / 2
    expect(y.value).toBe(8);
    expect(y.projected).toBe(true);
  });

  it('a finished term still waiting for its final counts as projected too', () => {
    // I posted 9; II is over without a final (average 6.4 -> 6); III runs at 7.5 -> 8
    const y = projectYear(by10, [posted(9), running(6.4), running(7.5), empty], []);
    expect(y.terms.map((t) => t.value)).toEqual([9, 6, 8, null]);
    expect(y.terms.map((t) => t.projected)).toEqual([false, true, true, false]);
    expect(y.value).toBe(7.7);
  });

  it('a term without marks is left out; nothing at all gives no year', () => {
    expect(projectYear(by10, [empty, running(8.2), empty, empty], []).value).toBe(8);
    const none = projectYear(by10, [empty, empty, empty, empty], []);
    expect(none.value).toBeNull();
    expect(none.projected).toBe(false);
  });

  it('rounds the projected term at x.5 by the scale’s final rule', () => {
    expect(projectYear(by10, [running(7.5)], []).terms[0]!.value).toBe(8);
    expect(projectYear(by10, [running(7.49)], []).terms[0]!.value).toBe(7);
    expect(projectYear(ru5, [running(3.5)], []).terms[0]!.value).toBe(4);
    // lower is better: half goes toward the better mark
    expect(projectYear(de16, [running(2.5)], []).terms[0]!.value).toBe(2);
  });

  it('trimesters and halves work the same', () => {
    const tri = projectYear(by10, [posted(7), posted(8), running(9.6)], []);
    expect(tri.terms.map((t) => t.value)).toEqual([7, 8, 10]);
    expect(tri.value).toBe(8.3);
    const half = projectYear(by10, [posted(6), running(7.7)], []);
    expect(half.value).toBe(7);
    expect(half.projected).toBe(true);
  });

  it('a final rule that is not arithmetic projects nothing: only posted finals go in', () => {
    const teacher = { ...by10, finalRule: 'teacher-decides' as const };
    const y = projectYear(teacher, [posted(8), running(9.4), empty, empty], []);
    expect(y.terms[1]).toEqual({ value: null, projected: false });
    expect(y.value).toBe(8);
    expect(y.projected).toBe(false);
    expect(projectYear(teacher, [running(9.4)], []).value).toBeNull();
    // pct-100: finalRule unknown, the year from all marks once some term goes in
    expect(projectYear(pct100, [running(80)], [{ values: [80, 90] }]).value).toBeNull();
    expect(projectYear(pct100, [posted(85)], [{ values: [80, 90] }]).value).toBe(85);
  });
});
