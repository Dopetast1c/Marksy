import { inSentence } from '@marksy/i18n';
import type { TFunction } from 'i18next';
import { useEffect, useState } from 'react';
import type { StudyCurrent, StudySession } from '../api/queries';
import { useStudyActions, useStudyCurrent } from '../api/queries';
import { useSchoolTz } from '../hooks/useStudent';
import { dateStyle, intlLocale, useT } from '../i18n';
import { dayWord } from '../lib/days';
import { clock } from '../lib/duration';
import { todayIn } from '../lib/time';
import { PauseIcon, PlayIcon, StopIcon } from './icons';

// The timer bar (docs/design.md 6.7, ux-principles D48): one, above the tab bar on every screen while a session of the
// child runs or is paused, like a mini-player. A dot (green while running, the low colour while paused), the subject or
// "Study session" (study.session), what for ("for the lesson, tomorrow", study.forLesson; "review", study.kind.review;
// "No subject", study.noSubject) with "paused", the time ticking each second, pause or resume, and ■ to finish.
// Finishing never marks the lesson ready: "ready" stays its own tap in the lesson menu.

/** The seconds of a session up to now: the server's time before the running stretch, plus the stretch itself */
export function useStudyElapsed(s: StudyCurrent | null | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  const running = !!s?.runningSince;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  if (!s) return 0;
  return s.activeSec + (s.runningSince ? Math.max(0, (now - new Date(s.runningSince).getTime()) / 1000) : 0);
}

/** "for the lesson, tomorrow" (study.forLesson), "review" (study.kind.review) or "" */
export function studyWhat(t: TFunction, s: Pick<StudySession, 'lessonDate' | 'kind' | 'subject'>, today: string) {
  if (s.lessonDate)
    return t('study.forLesson', { day: inSentence(dayWord(t, s.lessonDate, today, dateStyle()), intlLocale()) });
  return s.kind === 'review' && s.subject ? t('study.kind.review') : '';
}

export function StudyBar({ studentId }: { studentId: string }) {
  const t = useT();
  const tz = useSchoolTz(studentId);
  const current = useStudyCurrent(studentId).data;
  const { pause, stop } = useStudyActions(studentId);
  const elapsed = useStudyElapsed(current);
  if (!current) return null;
  const paused = current.paused;
  const what = studyWhat(t, current, todayIn(tz)) || (current.subject ? '' : t('study.noSubject'));
  return (
    <div
      role="status"
      aria-label={t('study.session')}
      className="flex items-center gap-2.5 bg-ink py-2 pr-3.5 pl-4 text-bg"
    >
      <span
        aria-hidden="true"
        className={`size-2 flex-none rounded-full ${
          paused
            ? 'bg-band-low-fg'
            : 'animate-[studypulse_2s_ease-in-out_infinite] bg-band-good-fg motion-reduce:animate-none'
        }`}
      />
      <span className="flex min-w-0 flex-1 flex-col leading-[1.2]">
        <b className="truncate text-[14px]">{current.subject?.name ?? t('study.session')}</b>
        <span className="truncate text-[12px] opacity-75">
          {[what, paused ? t('study.paused') : ''].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className={`mr-1 font-display text-[18px] leading-none font-bold ${paused ? 'opacity-60' : ''}`}>
        {clock(elapsed)}
      </span>
      <button
        type="button"
        aria-label={paused ? t('study.resume') : t('study.pause')}
        disabled={pause.isPending}
        onClick={() => pause.mutate(!paused)}
        className="grid size-9 flex-none place-items-center rounded-full bg-bg/15"
      >
        {paused ? <PlayIcon size={18} /> : <PauseIcon size={18} />}
      </button>
      <button
        type="button"
        aria-label={t('study.stop')}
        disabled={stop.isPending}
        onClick={() => stop.mutate()}
        className="grid size-9 flex-none place-items-center rounded-full bg-bg/25"
      >
        <StopIcon size={18} />
      </button>
    </div>
  );
}
