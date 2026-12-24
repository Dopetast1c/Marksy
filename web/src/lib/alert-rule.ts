import type { GradingScale } from '@marksy/core';
import type { TFunction } from 'i18next';
import { numbers } from './numbers';

// How a notification rule reads in the settings (docs/design.md 11, the prototype's alertTitle and alertSub): what it
// waits for, in the child's own scale ("A mark below 5" where higher is better, "worse than 4" where 1 is best), and
// when it sends.

/** The events the app sends today; the others (homework, averages) are listed once they do */
export const SENT_EVENTS = ['mark', 'changed', 'absence', 'comment', 'tag', 'summary'] as const;
/** The weekly summary's hour on the last day of the person's week (the server's SUMMARY_AT) */
export const SUMMARY_TIME = '18:00';

/** A tag rule's moments, in the prototype's order (TAG_MOMENTS) */
export const TAG_MOMENTS = ['new', 'before', 'evening', 'saturday'] as const;
export type TagMoment = (typeof TAG_MOMENTS)[number];
/** "N days before" when a rule does not say (the server's default too) */
export const DAYS_BEFORE = 3;

export interface RuleView {
  event: string;
  condition: Record<string, unknown>;
  when: string;
  subjects: string[];
}

/** The family's tags as a rule names them */
export interface TagRef {
  id: string;
  name: string;
  presetKey: string | null;
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The tags a tag rule names: by id, or (a default rule) by the preset they started as */
export function ruleTags<T extends TagRef>(condition: Record<string, unknown>, tags: readonly T[]): T[] {
  const ids = strings(condition.tags);
  const presets = strings(condition.presetKeys);
  return tags.filter((tag) => ids.includes(tag.id) || (!!tag.presetKey && presets.includes(tag.presetKey)));
}

export function ruleMoments(condition: Record<string, unknown>): TagMoment[] {
  const set = strings(condition.moments);
  return TAG_MOMENTS.filter((m) => set.includes(m));
}

export const daysBeforeOf = (condition: Record<string, unknown>) =>
  typeof condition.daysBefore === 'number' && condition.daysBefore >= 1 ? condition.daysBefore : DAYS_BEFORE;

export function ruleTitle(
  t: TFunction,
  rule: RuleView,
  scale: GradingScale | null,
  locale: string,
  tags: readonly TagRef[] = [],
): string {
  if (rule.event === 'tag') {
    const names = ruleTags(rule.condition, tags).map((x) => x.name);
    return names.length ? t('notify.rule.tag', { names: names.join(', ') }) : t('notify.rule.tag.none');
  }
  if (rule.event !== 'mark') return t(`notify.rule.${rule.event}`);
  const c = rule.condition;
  if (c.dir === 'band' && typeof c.band === 'string') {
    const band = t(`band.${c.band}`);
    // "A mark of 9–10 (excellent)": the range from the child's scale, the word for the band
    const range = scale && numbers(scale, locale).range(c.band as keyof GradingScale['bands']);
    return t('notify.rule.mark.band', { range: range || band, band });
  }
  if ((c.dir === 'worse' || c.dir === 'notWorse') && typeof c.value === 'number' && scale) {
    const value = numbers(scale, locale).value(c.value);
    const higher = scale.higherIsBetter;
    const key =
      c.dir === 'worse'
        ? higher
          ? 'notify.rule.mark.below'
          : 'notify.rule.mark.worse'
        : higher
          ? 'notify.rule.mark.notBelow'
          : 'notify.rule.mark.notWorse';
    return t(key, { value });
  }
  return t('notify.rule.mark.any');
}

/** "19:00" in the reader's locale */
export function clockTime(hhmm: string, locale: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, 0, 1, h, m)),
  );
}

/** "in the evening at 19:00 · Milena · 2 subjects" */
export function ruleSub(t: TFunction, rule: RuleView, child: string | null, locale: string): string {
  // a tag rule's timing is its moments: "as soon as it appears, the evening before"
  const timing =
    rule.event === 'tag'
      ? ruleMoments(rule.condition)
          .map((m) =>
            m === 'before'
              ? t('notify.moment.before.sub', { count: daysBeforeOf(rule.condition) })
              : t(`notify.moment.${m}.sub`),
          )
          .join(', ')
      : rule.event === 'summary'
        ? t('notify.when.weekly', { time: clockTime(SUMMARY_TIME, locale) })
        : rule.when === 'evening'
          ? t('notify.when.evening', { time: clockTime('19:00', locale) })
          : t('notify.when.now');
  return [timing, child, rule.subjects.length ? t('notify.rule.subjects', { count: rule.subjects.length }) : null]
    .filter(Boolean)
    .join(' · ');
}
