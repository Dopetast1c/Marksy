import { inSentence } from '@marksy/i18n';
import { daysBetween, shortDate } from '@marksy/core';
import type { GradingScale, ShortDateStyle } from '@marksy/core';
import type { TFunction } from 'i18next';
import type { ChildEvent } from '../api/queries';
import type { Kind } from './period';
import { holidaysFrom } from './holidays';
import { numbers } from './numbers';
import { tagHitText } from './tag-hit';
import { formatTime, todayIn } from './time';

// The words of an Attention (screen.events) row (docs/design.md 5.2a, ux-principles D43, D56): the API sends facts only (a mark, a
// subject, a date, two averages), this turns them into the row's two lines in the interface language. No advice:
// what a row says is what the diary says.

type Mark = { raw: string };

/**
 * "Came in" under a row (docs/design.md 11): the person was told about this fact, how and when, in their own time zone;
 * the time alone today, the day and the time before. Null when nothing came to them.
 */
export function sentText(
  t: TFunction,
  sent: ChildEvent['sent'],
  tz: string,
  locale: string,
  now = new Date(),
): string | null {
  if (!sent) return null;
  const at = new Date(sent.at);
  const when =
    todayIn(tz, at) === todayIn(tz, now)
      ? formatTime(at, tz, locale)
      : new Intl.DateTimeFormat(locale, {
          timeZone: tz,
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(at);
  return t(sent.channels.includes('push') ? 'event.sent.push' : 'event.sent.inbox', { when });
}

export function eventText(
  t: TFunction,
  e: ChildEvent,
  ctx: { scale: GradingScale | null; ds: ShortDateStyle; kind: Kind; termWord: string },
): { title: string; sub: string } {
  const f = e.facts as Record<string, unknown>;
  const subject = e.subject?.name ?? '';
  const day = shortDate(e.date, ctx.ds, { weekday: true });
  const avg = (v: unknown) => (ctx.scale && typeof v === 'number' ? numbers(ctx.scale).average(v) : '—');
  const forPeriod = t(`period.for.${ctx.kind}`, { name: inSentence(ctx.termWord, ctx.ds.locale) });
  switch (e.kind) {
    case 'low_mark': {
      const work = typeof f.workType === 'string' ? t(`workType.${f.workType}`) : null;
      const comment = typeof f.comment === 'string' && f.comment ? f.comment : null;
      return {
        title: t('event.lowMark', { subject, mark: (f.mark as Mark).raw }),
        sub: [work ? `${work}, ${day}` : day, comment].filter(Boolean).join(' · '),
      };
    }
    case 'average_down':
    case 'average_up':
      return {
        title: t(e.kind === 'average_down' ? 'event.avgDown' : 'event.avgUp', { subject }),
        sub: [
          t('event.avgChange', { prev: avg(f.prevAverage), cur: avg(f.average), forPeriod }),
          e.kind === 'average_down' && typeof f.count === 'number' ? t('marks.count', { count: f.count }) : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'absence':
      return { title: t('event.absence', { subject }), sub: day };
    case 'mark_changed':
      return {
        title: f.before
          ? t('event.markChanged', { subject, before: f.before as string, after: (f.mark as Mark).raw })
          : t('event.markChangedTo', { subject, after: (f.mark as Mark).raw }),
        sub: t('event.changedSub', { date: shortDate(e.date, ctx.ds) }),
      };
    case 'mark_removed':
      return {
        title: t('event.markRemoved', { subject, mark: (f.mark as Mark).raw }),
        sub: t('event.changedSub', { date: shortDate(e.date, ctx.ds) }),
      };
    case 'teacher_comment':
      return {
        title: t('event.comment', {
          subject,
          day: new Intl.DateTimeFormat(ctx.ds.locale, { timeZone: 'UTC', weekday: 'short' }).format(
            new Date(`${e.date}T12:00:00Z`),
          ),
        }),
        sub: t('event.quote', { text: String(f.text ?? '') }),
      };
    case 'account_action':
      // the diary refused the login: nothing is read until someone acts (5.2a)
      return { title: t(`event.account.${String(f.action)}`), sub: t('event.account.sub') };
    case 'tag': {
      // "Tag · Subject", then when and what matched, as in the timetable's "Worth a look" (6.3)
      const tag = f.tag as { name: string };
      const { when, words } = tagHitText(
        t,
        {
          daysLeft: Number(f.daysLeft ?? 0),
          date: e.date,
          slot: typeof f.slot === 'number' ? f.slot : null,
          field: String(f.field ?? ''),
          snippet: typeof f.snippet === 'string' ? f.snippet : null,
          setOn: typeof f.sourceDate === 'string' ? f.sourceDate : null,
        },
        ctx.ds,
      );
      return { title: [tag.name, subject].filter(Boolean).join(' · '), sub: [when, words].filter(Boolean).join(' · ') };
    }
    case 'holidays_ahead': {
      const start = String(f.start);
      const end = String(f.end);
      const days = daysBetween(start, end) + 1;
      return {
        title: holidaysFrom(t, f.kind as string | null, shortDate(start, ctx.ds)),
        // the provider's remark about the dates (which grades) stays a quiet note in School (more.school), not a fact here (D51)
        sub: [t('event.holidaysUntil', { date: shortDate(end, ctx.ds) }), t('days.count', { count: days })].join(' · '),
      };
    }
  }
}
