import type { StudyPeriod } from '../api/queries';
import { useT } from '../i18n';
import { duration } from '../lib/duration';
import { NO_SUBJECT_STYLE, subjectStyle } from '../lib/subject-color';
import { formatTime } from '../lib/time';
import { studyWhat } from './StudyBar';

// A study session as a row (docs/design.md 5.8, 6.7): start and end on the left, the subject's bar (dotted for an
// estimate), the subject or "No subject" (study.noSubject), what for ("for the lesson, tomorrow", "review", "from the
// “ready” ticks" study.byTicks, "typed in" study.manual) and the time, "≈ 46 min" for an estimate. A batch of ticks
// is a row without time: "4 “ready” ticks in 2 min" (study.batch) and "time not counted" (study.dayNoTime), no judgement.
// Estimates are never mixed silently with timer rows: the ≈, the dotted bar and the words say which is which.

export type StudyItem = StudyPeriod['days'][number]['items'][number];

export function SessionRow({
  item,
  tz,
  locale,
  today,
}: {
  item: StudyItem;
  tz: string;
  locale: string;
  today: string;
}) {
  const t = useT();
  const grid = 'grid grid-cols-[48px_3px_1fr_auto] items-center gap-x-2.5 border-t border-line py-2 first:border-t-0';
  if (item.type === 'batch') {
    return (
      <div className={grid}>
        <span className="text-right text-[12px] leading-[1.25] text-ink3">{formatTime(item.at, tz, locale)}</span>
        <span className="w-0 self-stretch border-l-2 border-dashed border-line" />
        <span className="col-span-2 flex min-w-0 flex-col">
          <b className="text-[14px] text-ink2">
            {t('study.batch', { count: item.count, span: duration(t, Math.max(60, item.spanSec)) })}
          </b>
          <span className="text-[12.5px] text-ink3">{t('study.dayNoTime')}</span>
        </span>
      </div>
    );
  }
  const estimate = item.source === 'inferred';
  const what = [
    studyWhat(t, item, today),
    estimate ? t('study.byTicks') : item.source === 'manual' ? t('study.manual') : '',
  ].filter(Boolean);
  return (
    <div className={grid} style={item.subject ? subjectStyle(item.subject.name, item.subject.color) : NO_SUBJECT_STYLE}>
      <span className="text-right text-[12px] leading-[1.25] text-ink3">
        {formatTime(item.startedAt, tz, locale)}
        <br />
        {item.endedAt ? formatTime(item.endedAt, tz, locale) : ''}
      </span>
      <span className={`w-[3px] self-stretch ${estimate ? 'bg-subject-dotted' : 'bg-subject'}`} />
      <span className="flex min-w-0 flex-col">
        <b className="truncate text-[14px]">{item.subject?.name ?? t('study.noSubject')}</b>
        {what.length > 0 && <span className="text-[12.5px] text-ink3">{what.join(' · ')}</span>}
      </span>
      <span className={`whitespace-nowrap ${estimate ? 'font-bold text-ink2' : 'font-extrabold'}`}>
        {estimate ? '≈ ' : ''}
        {duration(t, item.activeSec)}
      </span>
    </div>
  );
}
