import type { GradingScale } from '@marksy/core';
import type { TFunction } from 'i18next';
import { numbers } from './numbers';

// How a notification rule reads in the settings (docs/design.md 11, the prototype's alertTitle and alertSub): what it
// waits for, in the child's own scale ("A mark below 5" where higher is better, "worse than 4" where 1 is best), and
// when it sends.

/** The events the app sends today; the others (tags, homework, averages, the week's summary) are listed once they do */
export const SENT_EVENTS = ['mark', 'changed', 'absence', 'comment'] as const;

export interface RuleView {
  event: string;
  condition: Record<string, unknown>;
  when: string;
  subjects: string[];
}

export function ruleTitle(t: TFunction, rule: RuleView, scale: GradingScale | null, locale: string): string {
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
  return [
    rule.when === 'evening' ? t('notify.when.evening', { time: clockTime('19:00', locale) }) : t('notify.when.now'),
    child,
    rule.subjects.length ? t('notify.rule.subjects', { count: rule.subjects.length }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
