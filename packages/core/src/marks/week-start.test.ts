import { describe, expect, it } from 'vitest';
import { periodInstance } from './periods';
import { diaryWeekStart, localeWeekStart, resolveWeekStart, schoolWeekStart, weekStartPrefOf } from './week-start';

describe('week start (D66)', () => {
  it('"As at school" follows the diary, then the person’s locale', () => {
    expect(resolveWeekStart('school', { weekStart: 1 }, 'en-US')).toBe(1);
    expect(resolveWeekStart('school', { weekStart: 0 }, 'ru')).toBe(0);
    // a diary that does not say: the locale
    expect(resolveWeekStart('school', {}, 'ru')).toBe(1);
    expect(resolveWeekStart('school', {}, 'en-US')).toBe(0);
    expect(schoolWeekStart({ weekStart: undefined }, 'de')).toBe(1);
  });

  it('a chosen day wins over the diary and the locale', () => {
    expect(resolveWeekStart(0, { weekStart: 1 }, 'ru')).toBe(0);
    expect(resolveWeekStart(6, { weekStart: 1 }, 'ru')).toBe(6);
    expect(resolveWeekStart(1, {}, 'en-US')).toBe(1);
  });

  it('reads the locale through Intl, Monday when it cannot', () => {
    expect(localeWeekStart('pl')).toBe(1);
    expect(localeWeekStart('pt-BR')).toBe(0);
    expect(localeWeekStart('not a locale')).toBe(1);
  });

  it('a stored value that is not a choice reads as "As at school"', () => {
    expect(weekStartPrefOf(undefined)).toBe('school');
    expect(weekStartPrefOf(3)).toBe('school');
    expect(weekStartPrefOf('mon')).toBe('school');
    expect(weekStartPrefOf(0)).toBe(0);
  });

  it('the diary is read in its own weeks, Monday when it does not say, whatever a person chose', () => {
    expect(diaryWeekStart({ weekStart: 0 })).toBe(0);
    expect(diaryWeekStart({})).toBe(1);
  });

  it('two people, one child: "This week" starts where each of them starts the week', () => {
    const ctx = { today: '2026-10-14', schoolYear: { from: '2026-09-01', to: '2027-05-31' }, terms: [] };
    const monday = periodInstance({ ...ctx, weekStart: resolveWeekStart('school', { weekStart: 1 }, 'ru') }, 'week', 0);
    const sunday = periodInstance({ ...ctx, weekStart: resolveWeekStart(0, { weekStart: 1 }, 'ru') }, 'week', 0);
    expect(monday).toMatchObject({ from: '2026-10-12', end: '2026-10-18' });
    expect(sunday).toMatchObject({ from: '2026-10-11', end: '2026-10-17' });
  });
});
