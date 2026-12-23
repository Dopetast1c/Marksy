import { z } from 'zod';

// Where a week starts (docs/design.md 6, 5.6a; ux-principles D66). The first day of the week is personal: "As at
// school" (the default) follows the diary's calendar (manifest.calendar.weekStart), and a diary that does not say
// follows the person's locale; or the person picks Monday, Sunday or Saturday. It moves where weeks begin in periods,
// calendars and the timetable's week for that person only. Which days are school days and which are the weekend stays
// the school's (manifest.calendar.weekend, schoolDays), whatever the setting. Weekdays are numbered 0 = Sunday.

/** The days a person may start the week on, in the order the setting offers them */
export const WEEK_START_DAYS = [1, 0, 6] as const;

/** users.settings.weekStart: 'school' or one of WEEK_START_DAYS */
export const weekStartPref = z.union([z.literal('school'), z.literal(1), z.literal(0), z.literal(6)]);
export type WeekStartPref = z.infer<typeof weekStartPref>;

/** A stored value as the app reads it: anything unknown is 'school' */
export function weekStartPrefOf(stored: unknown): WeekStartPref {
  const parsed = weekStartPref.safeParse(stored);
  return parsed.success ? parsed.data : 'school';
}

type WeekInfoLocale = Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };

/** The first day of the week in a locale (CLDR, through Intl); Monday when the runtime cannot tell */
export function localeWeekStart(locale: string): number {
  try {
    const l = new Intl.Locale(locale).maximize() as WeekInfoLocale;
    const first = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
    // Intl counts 1 = Monday ... 7 = Sunday
    return first ? first % 7 : 1;
  } catch {
    return 1;
  }
}

/** What "As at school" means: the diary's calendar, else the person's locale */
export function schoolWeekStart(calendar: { weekStart?: number | undefined }, locale: string): number {
  return calendar.weekStart ?? localeWeekStart(locale);
}

/**
 * The one place that decides where a person's week starts: every period range ("This week", "Last week", the
 * comparison with the previous week), the period sheet's calendar, the timetable's week and the alert-rule text.
 */
export function resolveWeekStart(
  pref: WeekStartPref,
  calendar: { weekStart?: number | undefined },
  locale: string,
): number {
  return pref === 'school' ? schoolWeekStart(calendar, locale) : pref;
}

/**
 * The diary's own week, for reading it (the collector's fetch units and coverage weeks): what the diary says, else
 * Monday. Never personal: two people with different settings read the same weeks.
 */
export function diaryWeekStart(calendar: { weekStart?: number | undefined }): number {
  return calendar.weekStart ?? 1;
}
