import { inSentence } from '@marksy/i18n';
import { useState } from 'react';
import type { Lesson } from '../api/queries';
import { useStudyActions, useStudyOptions } from '../api/queries';
import { useSchoolTz } from '../hooks/useStudent';
import { dateStyle, intlLocale, useT } from '../i18n';
import { dayWord } from '../lib/days';
import { subjectStyle } from '../lib/subject-color';
import { todayIn } from '../lib/time';
import { BottomSheet } from './BottomSheet';
import { BackIcon, ChevIcon, PlayIcon } from './icons';
import { TagNoteIcon } from './LessonRow';
import { Stripe } from './Section';

// "Study" (study.start; docs/design.md 6.7): the two-step sheet behind the entry on Home and on Study. Step one: "Soon"
// (study.soon: up to four lessons worth starting now, the server's choice), then every subject of the year with its next
// lesson ("next lesson: Tue, 20 Oct", study.nextLesson), sorted by it, then "No subject" (study.noSubject). Step two,
// after a subject, with a back arrow: "Review, no lesson" (study.review) first, then the subject's lessons still ahead in
// the next two weeks with day, number, homework or topic, tags and "ready" when marked. One tap starts the timer.

export function StudyStartSheet({
  studentId,
  open,
  onClose,
}: {
  studentId: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const ds = dateStyle();
  const locale = intlLocale();
  const today = todayIn(useSchoolTz(studentId));
  const options = useStudyOptions(studentId, open).data;
  const { start } = useStudyActions(studentId);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [error, setError] = useState(false);

  const close = () => {
    setSubjectId(null);
    setError(false);
    onClose();
  };
  const go = (body: { subjectId?: string; lessonId?: string }) =>
    start.mutate(body, { onSuccess: close, onError: () => setError(true) });

  const lessonRow = (l: Lesson, withSubject: boolean) => {
    const day = dayWord(t, l.date, today, ds);
    const when = l.slot != null ? t('study.lessonWhen', { day, slot: l.slot }) : day;
    return (
      <button
        key={l.id}
        type="button"
        onClick={() => go({ lessonId: l.id })}
        className="flex w-full items-stretch gap-3 py-2.5 text-left"
      >
        <Stripe subject={subjectStyle(l.subjectName, l.subjectColor)} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b>{withSubject ? `${l.subjectName} · ${when}` : when}</b>
          <span data-content="" className="truncate text-small text-ink3">
            {l.ownHomework[0]?.text ?? l.homework ?? l.topic ?? t('study.noHomework')}
          </span>
          {l.tags.length > 0 && (
            <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
              {l.tags.map((h) => (
                <span
                  key={h.tag.id}
                  className={`inline-flex items-center gap-1 text-[12.5px] font-extrabold ${
                    h.tag.tone === 'important' ? 'text-band-low-fg' : 'text-accent'
                  }`}
                >
                  <TagNoteIcon name={h.tag.icon} size={14} />
                  {h.tag.name}
                </span>
              ))}
            </span>
          )}
        </span>
        {l.ready ? (
          <span className="self-center text-[12.5px] font-extrabold text-band-good-fg">{t('lesson.ready')}</span>
        ) : (
          <PlayIcon size={18} className="flex-none self-center text-accent" />
        )}
      </button>
    );
  };

  const label = t('study.start');
  const subject = options?.subjects.find((s) => s.subject.id === subjectId)?.subject ?? null;
  let body;
  if (!options) body = <span className="text-ink3">{t('app.loading')}</span>;
  else if (subject) {
    const lessons = options.lessons.filter((l) => l.subjectId === subject.id);
    body = (
      <>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={t('app.back')}
            onClick={() => setSubjectId(null)}
            className="-ml-2 grid size-11 flex-none place-items-center rounded-pill text-ink"
          >
            <BackIcon size={20} />
          </button>
          <b className="text-[18px] font-extrabold">{subject.name}</b>
        </div>
        <button
          type="button"
          onClick={() => go({ subjectId: subject.id })}
          className="flex w-full items-stretch gap-3 py-2.5 text-left"
        >
          <Stripe subject={subjectStyle(subject.name, subject.color)} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <b>{t('study.review')}</b>
            <span className="text-small text-ink3">{t('study.reviewSub')}</span>
          </span>
          <PlayIcon size={18} className="flex-none self-center text-accent" />
        </button>
        <span className="mt-1.5 text-label text-ink3 uppercase">{t('study.lessonsAhead')}</span>
        {lessons.length ? (
          lessons.map((l) => lessonRow(l, false))
        ) : (
          <span className="text-small text-ink3">{t('study.noLessonsAhead')}</span>
        )}
      </>
    );
  } else {
    const soon = options.soon.map((id) => options.lessons.find((l) => l.id === id)).filter((l): l is Lesson => !!l);
    body = (
      <>
        <b className="text-[18px] font-extrabold">{label}</b>
        {soon.length > 0 && (
          <>
            <span className="text-label text-ink3 uppercase">{t('study.soon')}</span>
            {soon.map((l) => lessonRow(l, true))}
          </>
        )}
        <span className="mt-1.5 text-label text-ink3 uppercase">{t('study.subjects')}</span>
        {options.subjects.map(({ subject: s, next }) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSubjectId(s.id)}
            className="flex w-full items-stretch gap-3 py-2.5 text-left"
          >
            <Stripe subject={subjectStyle(s.name, s.color)} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <b>{s.name}</b>
              <span className="text-small text-ink3">
                {next
                  ? t('study.nextLesson', { when: inSentence(dayWord(t, next, today, ds), locale) })
                  : t('study.noLessonAhead')}
              </span>
            </span>
            <ChevIcon className="flex-none self-center text-ink3" />
          </button>
        ))}
        <button type="button" onClick={() => go({})} className="mt-2 h-12 rounded-pill bg-surface2 font-bold text-ink">
          {t('study.noSubject')}
        </button>
      </>
    );
  }
  return (
    <BottomSheet open={open} onClose={close} label={subject?.name ?? label}>
      {error && (
        <span role="alert" className="text-small font-semibold text-band-critical-fg">
          {t('study.failed')}
        </span>
      )}
      {body}
    </BottomSheet>
  );
}
