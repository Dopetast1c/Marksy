import { scaleUnit } from '@marksy/core';
import type { GradingScale } from '@marksy/core';
import type { TFunction } from 'i18next';
import { numbers } from './numbers';

// How a notification rule reads in the settings (docs/design.md 11, the prototype's alertTitle and alertSub): what it
// waits for, in the child's own scale ("A mark below 5" where higher is better, "worse than 4" where 1 is best), and
// when it sends.

/** The events the app sends today */
export const SENT_EVENTS = ['mark', 'changed', 'absence', 'comment', 'average', 'tag', 'homework', 'summary'] as const;
/** The homework digest's time when its rule does not say (the server's DIGEST_AT) */
export const DIGEST_TIME = '19:00';
/** The events that are a digest at their own moment: no subjects, no "when", no check */
export const DIGEST_EVENTS: readonly string[] = ['summary', 'homework'];

/** An average rule's step in scale units (one by-10 point, the prototype's choices); stored in the scale's numbers */
export const AVERAGE_STEPS = [0.3, 0.5, 1, 1.5, 2] as const;
/** The least marks in the period for an average to count (the prototype's choices) */
export const AVERAGE_MIN_MARKS = [1, 2, 3, 5] as const;
export const AVERAGE_PERIODS = ['week', 'month', 'term', 'year'] as const;
export type AveragePeriod = (typeof AVERAGE_PERIODS)[number];

export interface AverageCond {
  dir: 'down' | 'up' | 'any';
  step: number;
  period: AveragePeriod;
  minMarks: number;
}

/** An average rule's condition as stored, with the default rule's values for anything missing */
export function averageCondOf(condition: Record<string, unknown>, unit: number): AverageCond {
  const c = condition;
  return {
    dir: c.dir === 'up' || c.dir === 'any' ? c.dir : 'down',
    step: typeof c.step === 'number' && c.step > 0 ? c.step : 0.5 * unit,
    period: (AVERAGE_PERIODS as readonly string[]).includes(c.period as string) ? (c.period as AveragePeriod) : 'week',
    minMarks: typeof c.minMarks === 'number' && c.minMarks >= 1 ? c.minMarks : 2,
  };
}

/** "0.5", "1": a step as a plain number in the reader's locale */
export const stepText = (step: number, locale: string) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(step);

/** "fell" where higher is better, "got worse" where 1 is best: the word follows what the change means */
export const averageDirKey = (dir: AverageCond['dir'], higherIsBetter: boolean) =>
  dir === 'any' ? 'any' : higherIsBetter ? dir : dir === 'down' ? 'worse' : 'better';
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
  if (rule.event === 'average') {
    const c = averageCondOf(rule.condition, scale ? scaleUnit(scale) : 1);
    return t(`notify.rule.average.${averageDirKey(c.dir, scale?.higherIsBetter ?? true)}`, {
      step: stepText(c.step, locale),
    });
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

/** "the week against the week before · at least 2 marks": what an average rule compares */
function averageParts(t: TFunction, rule: RuleView, termKind: string | null | undefined): string[] {
  if (rule.event !== 'average') return [];
  const c = averageCondOf(rule.condition, 1);
  const vs =
    c.period === 'term'
      ? `notify.average.vs.term.${termKind && termKind !== 'none' ? termKind : 'other'}`
      : `notify.average.vs.${c.period}`;
  return [t(vs), t('notify.average.minMarks', { count: c.minMarks })];
}

/** "in the evening at 19:00 · Milena · 2 subjects" */
export function ruleSub(
  t: TFunction,
  rule: RuleView,
  child: string | null,
  locale: string,
  /** the child's word for a term (quarter, semester...), for an average rule over a term */
  termKind?: string | null,
): string {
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
        : rule.event === 'homework'
          ? t('notify.when.daily', {
              time: clockTime(
                typeof rule.condition.time === 'string' && /^\d{2}:\d{2}$/.test(rule.condition.time)
                  ? rule.condition.time
                  : DIGEST_TIME,
                locale,
              ),
            })
          : rule.when === 'evening'
            ? t('notify.when.evening', { time: clockTime('19:00', locale) })
            : t('notify.when.now');
  return [
    ...averageParts(t, rule, termKind),
    timing,
    child,
    rule.subjects.length ? t('notify.rule.subjects', { count: rule.subjects.length }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
