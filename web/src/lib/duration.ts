import type { TFunction } from 'i18next';

// Study time as people read it (design.md 5.8, 6.7): "1 h 20 min" (duration.hm), "46 min" (duration.m) in sentences and
// tiles; "1:20" under a chart's date; "12:34" or "1:02:03" on the running timer. Whole minutes, rounded.

const minutesOf = (sec: number) => Math.max(0, Math.round(sec / 60));

/** "1 h 20 min", "2 h", "46 min" */
export function duration(t: TFunction, sec: number): string {
  const min = minutesOf(sec);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return t('duration.m', { m });
  return m ? t('duration.hm', { h, m }) : t('duration.h', { h });
}

/** "1:20" (hours and minutes) under a chart's date */
export function hoursMinutes(sec: number): string {
  const min = minutesOf(sec);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
}

/** The running timer: "12:34", "1:02:03" */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const ss = String(s % 60).padStart(2, '0');
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
