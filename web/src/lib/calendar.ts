import { addDays, addMonths, daysBetween, monthEndOf, monthStartOf, weekStartOf } from '@marksy/core';

// The calendar pictures of the period sheet (design.md 5.0): a month as rows of weeks, starting on the person's own
// first day of the week (D66, from the server), the school year's months, weekday names from Intl. Weekend and school
// days stay the school's; nothing here decides them.

const plain = (iso: string) => new Date(`${iso}T12:00:00Z`);

/** The rows of a month: each a week of seven days from the person's first day, the first and last reaching outside */
export function monthWeeks(month: string, weekStart: number): string[][] {
  const end = monthEndOf(month);
  const rows: string[][] = [];
  for (let w = weekStartOf(monthStartOf(month), weekStart); w <= end; w = addDays(w, 7))
    rows.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));
  return rows;
}

/** How many weeks back from the current one a week that starts on `rowStart` is: the offset of the period store */
export function weekOffset(today: string, weekStart: number, rowStart: string): number {
  return Math.round(daysBetween(rowStart, weekStartOf(today, weekStart)) / 7);
}

/** Months from a to b, whole months (b - a): the offset of a month instance counted back from today's month */
export function monthsBetween(a: string, b: string): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
}

/** The first days of every month a range touches */
export function monthsOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = monthStartOf(from); m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** Short weekday names in the language, in the order a week starts (0 = Sunday) */
export function weekdayNames(locale: string, weekStart: number): string[] {
  const f = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short' });
  // 2026-10-11 is a Sunday
  return Array.from({ length: 7 }, (_, i) => f.format(plain(addDays('2026-10-11', (weekStart + i) % 7))));
}

/** A month and its year as a calendar's heading ("October 2026"), from Intl */
export function monthYear(month: string, locale: string): string {
  const s = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(plain(month));
  return s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);
}

/** The day of the month, as a number for the "back to now" glyph */
export const dayOfMonth = (iso: string) => Number(iso.slice(8, 10));

/** The date a holiday list puts this day in, if any */
export function inHolidays(holidays: readonly { from: string; to: string }[] | undefined, d: string): boolean {
  return !!holidays?.some((h) => h.from <= d && d <= h.to);
}
