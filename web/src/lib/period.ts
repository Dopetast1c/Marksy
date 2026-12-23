import { inSentence } from '@marksy/i18n';
import { shortRange } from '@marksy/core';
import type { ShortDateStyle } from '@marksy/core';
import type { TFunction } from 'i18next';
import type { Schemas } from '../api/client';

// What the period bar says (docs/design.md 5.0, 6, ux-principles D2, D66): the kind ("Week" period.week, "Quarter"
// term.* from the term's kind), where the instance is from now ("3 weeks ago" schedule.weeksAgo, "This quarter"
// period.thisTerm.*) over its range ("12–18 Oct", "October", "Quarter I", "2026/27"), the "back to now" glyph's name
// and, once under the bar, what "was" (stat.was) refers to ("was: last week", bar.was). Short dates come from core's
// shortRange in the interface language; month names from Intl.

export type Instance = Schemas['Period'];
export type Kind = 'week' | 'month' | 'term' | 'year';

const plain = (iso: string) => new Date(`${iso}T12:00:00Z`);
const capital = (s: string, locale: string) => s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);
const monthName = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long' }).format(plain(iso));
const yearLabel = (i: Instance) => {
  const y = Number(i.from.slice(0, 4));
  return `${y}/${String((y + 1) % 100).padStart(2, '0')}`;
};

export function kindLabel(t: TFunction, kind: Kind, termKind: Instance['termKind'] = null): string {
  if (kind === 'term') return t(`term.${termKind ?? 'other'}`);
  return t(`period.${kind}`);
}

/**
 * A term's name: "Quarter II" (period.termN.*) from the term's kind and number, in the interface language. The
 * diary's own label is no name to show (a system may send a machine key, the demo diaries send a digit); it is used
 * only for a term without a number
 */
export function termTitle(
  t: TFunction,
  i: { termLabel: string | null; termKind: Instance['termKind']; termIndex: number | null; offset: number },
): string {
  if (i.termIndex == null && i.termLabel) return i.termLabel;
  return t(`period.termN.${i.termKind ?? 'other'}`, { roman: roman(i.termIndex ?? i.offset + 1) });
}

/**
 * The small line of the bar's period chip (design.md 5.0): where the instance is from now. "This week"
 * (period.thisWeek), "Last week", "3 weeks ago" (schedule.weeksAgo, as Timetable says it); "This quarter"
 * (period.thisTerm.*) with the term's own word; "This school year" (period.thisYear).
 */
export function nearLabel(t: TFunction, kind: Kind, offset: number, termKind: Instance['termKind'] = null): string {
  const tk = termKind ?? 'other';
  if (offset === 0)
    return kind === 'term'
      ? t(`period.thisTerm.${tk}`)
      : t(kind === 'week' ? 'period.thisWeek' : kind === 'month' ? 'period.thisMonth' : 'period.thisYear');
  if (offset === 1)
    return kind === 'term'
      ? t(`period.lastTerm.${tk}`)
      : t(kind === 'week' ? 'period.lastWeek' : kind === 'month' ? 'period.lastMonth' : 'period.lastYear');
  return kind === 'term'
    ? t(`period.termsAgo.${tk}`, { count: offset })
    : t(kind === 'week' ? 'schedule.weeksAgo' : kind === 'month' ? 'period.monthsAgo' : 'period.yearsAgo', {
        count: offset,
      });
}

/**
 * The bold line of the chip: the range itself. A week by its dates ("12–18 Oct"), a month by its name ("October"),
 * a term by its kind and number ("Quarter I"), a year by its label ("2026/27").
 */
export function rangeLabel(t: TFunction, i: Instance, ds: ShortDateStyle): string {
  switch (i.kind) {
    case 'week':
      return shortRange(i.from, i.end, ds);
    case 'month':
      return capital(monthName(i.from, ds.locale), ds.locale);
    case 'term':
      return termTitle(t, i);
    default:
      return yearLabel(i);
  }
}

/** The name of the "back to now" button (bar.back.*): what it returns to */
export function backLabel(t: TFunction, kind: Kind, termKind: Instance['termKind'] = null): string {
  return kind === 'term' ? t(`bar.back.term.${termKind ?? 'other'}`) : t(`bar.back.${kind}`);
}

/**
 * The quiet line under the bar on the screens that show "was" (stat.was): "was: last week" (bar.was) with the near
 * label of the instance before, inside a sentence; "nothing to compare with" when there is none. The first term
 * compares with last year's last term when Marksy has it ("was: in Quarter IV last year", D69)
 */
export function wasLine(
  t: TFunction,
  list: readonly Instance[],
  i: Instance,
  termKind: Instance['termKind'],
  locale: string,
  lastYearTerm: { termKind: NonNullable<Instance['termKind']>; termIndex: number } | null = null,
): string {
  const first = i.kind === 'term' && !list.some((x) => x.offset > i.offset);
  if (first && lastYearTerm)
    return t('bar.was', {
      what: t(`home.prev.lastYearTerm.${lastYearTerm.termKind}`, { roman: roman(lastYearTerm.termIndex) }),
    });
  if (!list.some((x) => x.offset === i.offset + 1)) return t('period.nothingToCompare');
  return t('bar.was', { what: inSentence(nearLabel(t, i.kind as Kind, i.offset + 1, termKind), locale) });
}

/** "2026/27": a school year by the calendar years it spans */
export const schoolYearLabel = yearLabel;

/** A month's name for a tile ("October"), capitalised as a title in the interface language */
export const monthTitle = (iso: string, locale: string) => capital(monthName(iso, locale), locale);

/** I, II, III, IV: how terms are numbered in a school year (the label sits next to the term word in the language) */
export function roman(n: number): string {
  const table: [number, string][] = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let out = '';
  for (const [v, s] of table) for (; n >= v; n -= v) out += s;
  return out;
}

/** "over the week", "over the quarter" (period.for.*): the period's span in a phrase ("no marks over the week") */
export function forPeriod(t: TFunction, kind: Kind, termKind: Instance['termKind'], locale: string): string {
  return t(`period.for.${kind}`, { name: inSentence(t(`term.${termKind ?? 'other'}`), locale) });
}
