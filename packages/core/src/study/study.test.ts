import { describe, expect, it } from 'vitest';
import { activeSeconds, inferStudy, recordedSeconds, studySchoolDays } from './study';
import type { StudyTick } from './study';

// Europe/Minsk is UTC+3 all year: 18:00 at home is 15:00 UTC.
const TZ = 'Europe/Minsk';
const at = (hhmm: string, day = '2026-10-21') => new Date(`${day}T${hhmm}:00+03:00`);
const tick = (lessonId: string, hhmm: string, openedAt: string | null = null, day = '2026-10-21'): StudyTick => ({
  lessonId,
  subjectId: `s-${lessonId}`,
  at: at(hhmm, day),
  openedAt: openedAt ? at(openedAt, day) : null,
});

describe('activeSeconds', () => {
  it('counts from start to stop without the pauses', () => {
    const events = [
      { kind: 'start' as const, at: at('18:00') },
      { kind: 'pause' as const, at: at('18:10') },
      { kind: 'resume' as const, at: at('18:30') },
      { kind: 'stop' as const, at: at('18:45') },
    ];
    expect(activeSeconds(events, at('20:00'))).toBe(25 * 60);
  });

  it('runs up to now while the session is on, and stands still while paused', () => {
    expect(activeSeconds([{ kind: 'start', at: at('18:00') }], at('18:07'))).toBe(7 * 60);
    const paused = [
      { kind: 'start' as const, at: at('18:00') },
      { kind: 'pause' as const, at: at('18:05') },
    ];
    expect(activeSeconds(paused, at('19:00'))).toBe(5 * 60);
  });

  it('a stopped session under a minute is kept as one minute', () => {
    expect(recordedSeconds(20)).toBe(60);
    expect(recordedSeconds(600)).toBe(600);
  });
});

describe('studySchoolDays', () => {
  // 2026-10-19 is a Monday; Saturday and Sunday off, Wednesday a holiday
  const cal = { weekend: [0, 6], holidays: [{ start: '2026-10-21', end: '2026-10-21' }] };

  it('counts school days of the range up to today, without the weekend and holidays', () => {
    expect(studySchoolDays(cal, '2026-10-19', '2026-10-25', '2026-10-30')).toBe(4);
    expect(studySchoolDays(cal, '2026-10-19', '2026-10-25', '2026-10-20')).toBe(2);
    expect(studySchoolDays(cal, '2026-10-26', '2026-11-01', '2026-10-20')).toBe(0);
  });
});

describe('inferStudy', () => {
  it('a gap of 3 to 90 minutes is an estimate for the later tick, from the earlier tick', () => {
    const { sessions, batches } = inferStudy([tick('a', '18:00'), tick('b', '18:40')], [], TZ);
    expect(batches).toEqual([]);
    expect(sessions).toEqual([
      {
        subjectId: 's-b',
        lessonId: 'b',
        startedAt: at('18:00'),
        endedAt: at('18:40'),
        activeSec: 2400,
        from: ['a', 'b'],
      },
    ]);
  });

  it('the first tick starts from the last app open when it was 3 to 90 minutes before, else it has no time', () => {
    expect(inferStudy([tick('a', '18:30', '18:00')], [], TZ).sessions).toEqual([
      { subjectId: 's-a', lessonId: 'a', startedAt: at('18:00'), endedAt: at('18:30'), activeSec: 1800, from: ['a'] },
    ]);
    expect(inferStudy([tick('a', '18:30', '16:30')], [], TZ).sessions).toEqual([]);
    expect(inferStudy([tick('a', '18:30', '18:29')], [], TZ).sessions).toEqual([]);
    expect(inferStudy([tick('a', '18:30')], [], TZ).sessions).toEqual([]);
  });

  it('ticks under 3 minutes apart are a batch: a fact, no minutes', () => {
    const { sessions, batches } = inferStudy(
      [tick('a', '21:00'), tick('b', '21:00'), tick('c', '21:01'), tick('d', '21:02')],
      [],
      TZ,
    );
    expect(sessions).toEqual([]);
    expect(batches).toEqual([
      { date: '2026-10-21', count: 4, firstAt: at('21:00'), lastAt: at('21:02'), lessonIds: ['a', 'b', 'c', 'd'] },
    ]);
  });

  it('a gap over 90 minutes is a break; after it, an app open may start the next estimate', () => {
    const { sessions } = inferStudy([tick('a', '16:00'), tick('b', '18:00', '17:30')], [], TZ);
    expect(sessions.map((s) => [s.lessonId, s.startedAt])).toEqual([['b', at('17:30')]]);
    // an open before the earlier tick does not reach over it
    expect(inferStudy([tick('a', '16:00'), tick('b', '18:00', '15:50')], [], TZ).sessions).toEqual([]);
  });

  it('the timer wins: no estimate where a recorded session overlaps the gap', () => {
    const timer = [{ startedAt: at('18:10'), endedAt: at('18:30') }];
    expect(inferStudy([tick('a', '18:00'), tick('b', '18:40')], timer, TZ).sessions).toEqual([]);
    const elsewhere = [{ startedAt: at('19:00'), endedAt: at('19:30') }];
    expect(inferStudy([tick('a', '18:00'), tick('b', '18:40')], elsewhere, TZ).sessions).toHaveLength(1);
  });

  it('days are the school’s: ticks on two days never make one estimate', () => {
    const { sessions } = inferStudy(
      [tick('a', '23:50', null, '2026-10-21'), tick('b', '00:20', null, '2026-10-22')],
      [],
      TZ,
    );
    expect(sessions).toEqual([]);
  });

  it('a batch then a later tick: the batch is a fact, the later tick counts from the batch’s last tick', () => {
    const { sessions, batches } = inferStudy([tick('a', '19:00'), tick('b', '19:01'), tick('c', '19:30')], [], TZ);
    expect(batches).toHaveLength(1);
    expect(sessions.map((s) => [s.lessonId, s.startedAt, s.activeSec])).toEqual([['c', at('19:01'), 29 * 60]]);
  });
});
