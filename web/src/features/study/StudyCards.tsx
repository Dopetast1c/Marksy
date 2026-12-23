import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useStudy, useStudyActions, useStudyCurrent } from '../../api/queries';
import { PlayIcon, StopIcon } from '../../components/icons';
import { Divider, SectionHeader } from '../../components/Section';
import { SessionRow } from '../../components/SessionRow';
import { StudyChart } from '../../components/StudyChart';
import { StudyStartSheet } from '../../components/StudyStart';
import { useSchoolTz } from '../../hooks/useStudent';
import { intlLocale, useT } from '../../i18n';
import { duration } from '../../lib/duration';
import type { Kind } from '../../lib/period';
import { NO_SUBJECT_STYLE, subjectStyle } from '../../lib/subject-color';
import { todayIn } from '../../lib/time';

// The two cards of study time outside its screen (docs/design.md 5.2, 5.4, 6.7): "Study today" (home.study.title) on
// Home, after today's marks, and the subject screen's "Study" (screen.study) at its very end. Both lead to the Study
// screen (study.all); both show time only, never next to marks.

const CARD = 'flex flex-col gap-2.5 rounded-lg bg-surface px-4 py-3.5 shadow-card';
const BUTTON = 'flex h-11 flex-1 items-center justify-center gap-2 rounded-pill text-[14px] font-extrabold';

/** Home: today's total, a chip per subject (≈ where estimated), "Study" or "Finish · Algebra", "All sessions" */
export function StudyTodayCard({ studentId }: { studentId: string }) {
  const t = useT();
  const navigate = useNavigate();
  const today = todayIn(useSchoolTz(studentId));
  const day = useStudy(studentId, { from: today, to: today }).data;
  const current = useStudyCurrent(studentId).data;
  const { stop } = useStudyActions(studentId);
  const [starting, setStarting] = useState(false);
  if (!day) return null;
  return (
    <>
      <SectionHeader
        title={t('home.study.title')}
        note={day.totalSec ? duration(t, day.totalSec) : t('home.study.none')}
      />
      <div className={CARD}>
        {day.bySubject.length ? (
          <div className="flex flex-wrap gap-x-3 gap-y-1.5">
            {day.bySubject.map((x) => (
              <span
                key={x.subject?.id ?? 'none'}
                style={x.subject ? subjectStyle(x.subject.name, x.subject.color) : NO_SUBJECT_STYLE}
                className="inline-flex items-center gap-1.5 text-[13px] text-ink2"
              >
                <i className="bg-subject size-2 rounded-full" />
                {x.subject?.name ?? t('study.noSubject')} {x.estimated ? '≈ ' : ''}
                {duration(t, x.sec)}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-small text-ink3">{t('home.study.hint')}</span>
        )}
        <div className="flex gap-2">
          {current ? (
            <button
              type="button"
              onClick={() => stop.mutate()}
              className={`${BUTTON} min-w-0 bg-accent text-accent-ink`}
            >
              <StopIcon size={16} />
              <span className="truncate">
                {t('home.study.stop', { what: current.subject?.name ?? t('study.session') })}
              </span>
            </button>
          ) : (
            <button type="button" onClick={() => setStarting(true)} className={`${BUTTON} bg-accent text-accent-ink`}>
              <PlayIcon size={16} />
              {t('study.start')}
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate(`/s/${studentId}/study`)}
            className={`${BUTTON} bg-surface2 text-ink`}
          >
            {t('study.all')}
          </button>
        </div>
      </div>
      <StudyStartSheet studentId={studentId} open={starting} onClose={() => setStarting(false)} />
    </>
  );
}

/**
 * The subject screen: under its own divider at the very end, the period's time on this subject with "was" (stat.was),
 * the same chart for this subject in its colour, the last three sessions and "All sessions". Hidden while the subject
 * has no time in the period nor in the one before.
 */
export function SubjectStudyCard({
  studentId,
  subjectId,
  kind,
  offset,
  title,
}: {
  studentId: string;
  subjectId: string;
  kind: Kind;
  offset: number;
  /** the period's name, as the bar writes it ("12–18 Oct", "Quarter II") */
  title: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const tz = useSchoolTz(studentId);
  const today = todayIn(tz);
  const s = useStudy(studentId, { period: kind, offset, subject: subjectId }).data;
  if (!s || (!s.totalSec && !s.prevTotalSec)) return null;
  const last = s.days
    .flatMap((d) => [...d.items].reverse())
    .filter((x): x is Extract<typeof x, { type: 'session' }> => x.type === 'session')
    .slice(0, 3);
  return (
    <>
      <Divider>{t('screen.study')}</Divider>
      <div className={`${CARD} subject-accent`}>
        <SectionHeader
          title={title}
          note={
            <>
              <b className="text-ink">{duration(t, s.totalSec)}</b>
              {s.prevTotalSec ? ` · ${t('stat.was', { value: duration(t, s.prevTotalSec) })}` : ''}
            </>
          }
        />
        {s.buckets.some((b) => b.sec > 0) && (
          <>
            <StudyChart kind={kind} buckets={s.buckets} />
            <span className="text-small text-ink3">{t('study.chart.noteSubject')}</span>
          </>
        )}
        {last.length > 0 && (
          <div className="flex flex-col">
            {last.map((x) => (
              <SessionRow key={x.id} item={x} tz={tz} locale={intlLocale()} today={today} />
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => navigate(`/s/${studentId}/study`)}
          className="min-h-11 self-end text-[13px] font-bold text-accent"
        >
          {t('study.all')}
        </button>
      </div>
    </>
  );
}
