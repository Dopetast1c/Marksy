import { inSentence } from '@marksy/i18n';
import { shortDate } from '@marksy/core';
import type { ShortDateStyle } from '@marksy/core';
import type { TFunction } from 'i18next';

// The words of a tag hit (docs/design.md 6.3), the same in the timetable's "Worth a look" (subject.attention) and in
// Attention (screen.events): "tomorrow, lesson 2 · topic: …" or "Tue, 20 Oct, lesson 4 · in 5 days · set Thu, 15 Oct: …".
// The diary's text is quoted as the diary wrote it.

export interface TagHitWords {
  /** days from today to the lesson */
  daysLeft: number;
  date: string;
  slot: number | null;
  field: string;
  snippet: string | null;
  /** for a homework hit, the day it was set */
  setOn: string | null;
}

export function tagHitText(t: TFunction, h: TagHitWords, ds: ShortDateStyle): { when: string; words: string | null } {
  const n = h.daysLeft;
  const day =
    n === 0
      ? inSentence(t('day.today'), ds.locale)
      : n === 1
        ? inSentence(t('home.tomorrow'), ds.locale)
        : shortDate(h.date, ds, { weekday: true });
  const when = [
    h.slot != null ? t('schedule.attentionWhen', { day, slot: h.slot }) : day,
    n > 1 ? t('schedule.attentionIn', { count: n }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const words = !h.snippet
    ? null
    : h.field === 'homework' && h.setOn
      ? t('schedule.attentionHomework', { date: shortDate(h.setOn, ds, { weekday: true }), text: h.snippet })
      : h.field === 'topic'
        ? t('schedule.attentionTopic', { text: h.snippet })
        : h.snippet;
  return { when, words };
}
