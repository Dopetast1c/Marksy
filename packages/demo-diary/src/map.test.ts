import { createMemoryDrift, driftChecker } from '@marksy/core';
import { describe, expect, it } from 'vitest';
import { mapCalendar, mapLesson } from './map';
import type { LessonRaw, YearResponse } from './api';

const lesson = (over: Partial<LessonRaw> = {}): LessonRaw => ({
  uid: 'L-1',
  n: 2,
  starts: '09:25',
  subject: { code: 'alg', title: 'Алгебра' },
  topic: null,
  homework: null,
  kind: null,
  marks: [],
  ...over,
});

describe('demo-full mapping', () => {
  it('builds a slot id while the diary has none', () => {
    const drift = createMemoryDrift();
    const l = mapLesson('2025-09-09', lesson({ uid: null }), driftChecker(drift, 'diary'));
    expect(l.externalId).toBe('slot:2025-09-09:2:alg');
  });

  it('turns an absence in the mark cell into attendance, never a mark', () => {
    const drift = createMemoryDrift();
    const l = mapLesson(
      '2025-09-09',
      lesson({ marks: [{ uid: 'M-9', value: 'н', type: null, note: null }] }),
      driftChecker(drift, 'diary'),
    );
    expect(l.marks).toEqual([]);
    expect(l.attendance).toEqual([
      expect.objectContaining({ status: 'absent', externalId: 'att:M-9', lessonExternalId: 'L-1' }),
    ]);
  });

  it('reports a new work type as drift and keeps the mark', () => {
    const drift = createMemoryDrift();
    const l = mapLesson(
      '2025-09-09',
      lesson({ marks: [{ uid: 'M-9', value: '7', type: 'POSTER', note: null }] }),
      driftChecker(drift, 'diary'),
    );
    expect(l.marks[0]).toMatchObject({ workType: 'other', workTypeRaw: 'POSTER', values: [7] });
    expect(drift.events).toEqual([expect.objectContaining({ kind: 'new_enum_value', sample: 'POSTER' })]);
  });
});

describe('the school’s own periods (D65)', () => {
  const year = (kind: string, short?: string): YearResponse => ({
    year: { code: '2026-2027', title: '2026/2027', from: '2026-09-01', till: '2027-05-31' },
    periods: [{ code: 'p1', kind, n: 1, ...(short && { short }), from: '2026-09-01', till: '2026-12-24' }],
    breaks: [],
    graded: true,
  });
  const termOf = (y: YearResponse, drift = createMemoryDrift()) => mapCalendar(y, driftChecker(drift, 'year')).terms;

  it('maps every kind a school divides its year into', () => {
    expect(termOf(year('QUARTER'))[0]!.kind).toBe('quarter');
    expect(termOf(year('TRIMESTER'))[0]!.kind).toBe('trimester');
    expect(termOf(year('HALF'))[0]!.kind).toBe('semester');
    expect(termOf(year('TERM'))[0]!.kind).toBe('other');
  });

  it('keeps the school’s own short name, and none where it gives none', () => {
    expect(termOf(year('TERM', 'P1'))[0]).toMatchObject({ kind: 'other', shortLabel: 'P1' });
    expect(termOf(year('QUARTER'))[0]!.shortLabel).toBeUndefined();
  });

  it('reports a new kind as drift and leaves the period out', () => {
    const drift = createMemoryDrift();
    expect(termOf(year('MODULE'), drift)).toEqual([]);
    expect(drift.events).toEqual([expect.objectContaining({ kind: 'new_enum_value', sample: 'MODULE' })]);
  });
});
