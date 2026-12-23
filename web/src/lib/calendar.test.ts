import { describe, expect, it } from 'vitest';
import {
  dayOfMonth,
  inHolidays,
  monthsBetween,
  monthsOf,
  monthWeeks,
  monthYear,
  weekdayNames,
  weekOffset,
} from './calendar';

describe('the period sheet’s calendar', () => {
  it('cuts a month into weeks from the person’s own first day', () => {
    // October 2026 starts on a Thursday
    const monday = monthWeeks('2026-10-01', 1);
    expect(monday[0]![0]).toBe('2026-09-28');
    expect(monday.at(-1)![6]).toBe('2026-11-01');
    expect(monday.every((w) => w.length === 7)).toBe(true);
    const sunday = monthWeeks('2026-10-01', 0);
    expect(sunday[0]![0]).toBe('2026-09-27');
    expect(sunday.at(-1)![0]).toBe('2026-10-25');
    expect(monthWeeks('2026-10-01', 6)[0]![0]).toBe('2026-09-26');
  });

  it('counts a row’s week back from the current one', () => {
    expect(weekOffset('2026-10-21', 1, '2026-10-19')).toBe(0);
    expect(weekOffset('2026-10-21', 1, '2026-10-12')).toBe(1);
    expect(weekOffset('2026-10-21', 0, '2026-10-11')).toBe(1);
    expect(weekOffset('2026-10-21', 1, '2026-10-26')).toBe(-1);
  });

  it('lists the school year’s months and counts months back', () => {
    expect(monthsOf('2026-09-01', '2027-05-31')).toHaveLength(9);
    expect(monthsOf('2026-09-01', '2027-05-31')[4]).toBe('2027-01-01');
    expect(monthsBetween('2026-09-01', '2026-10-01')).toBe(1);
    expect(monthsBetween('2026-12-01', '2027-02-01')).toBe(2);
    expect(monthsBetween('2026-11-01', '2026-10-01')).toBe(-1);
  });

  it('names the weekdays in the language, in the person’s order', () => {
    expect(weekdayNames('en', 1)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(weekdayNames('en', 0)[0]).toBe('Sun');
    expect(weekdayNames('en', 6)[0]).toBe('Sat');
    expect(monthYear('2026-10-01', 'ru')).toBe('Октябрь 2026 г.');
    expect(dayOfMonth('2026-10-07')).toBe(7);
  });

  it('knows a holiday day', () => {
    const holidays = [{ from: '2026-11-01', to: '2026-11-08' }];
    expect(inHolidays(holidays, '2026-11-08')).toBe(true);
    expect(inHolidays(holidays, '2026-11-09')).toBe(false);
    expect(inHolidays(undefined, '2026-11-01')).toBe(false);
  });
});
