import { useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { usePeriods, useStudy, useStudyCurrent } from '../../api/queries';
import { Body, Frame } from '../../app/Frame';
import { ContextBar } from '../../components/ContextBar';
import { EmptyState } from '../../components/EmptyState';
import { ChevIcon, PlayIcon } from '../../components/icons';
import { ScreenHeader } from '../../components/ScreenHeader';
import { ListCard, Note, SectionHeader, Stripe } from '../../components/Section';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SessionRow } from '../../components/SessionRow';
import { StudyChart } from '../../components/StudyChart';
import { StudyStartSheet } from '../../components/StudyStart';
import { useSchoolTz } from '../../hooks/useStudent';
import { dateStyle, intlLocale, useT } from '../../i18n';
import { dayCaption } from '../../lib/days';
import { duration } from '../../lib/duration';
import type { Kind } from '../../lib/period';
import { NO_SUBJECT_STYLE, subjectStyle } from '../../lib/subject-color';
import { todayIn } from '../../lib/time';
import { usePeriod, useStudyFilter } from '../../state/store';

// Study (screen.study; docs/design.md 5.8, 6.7, ux-principles D48), reached from "Study today" (home.study.title) on
// Home and from the subject screen's Study card. The period bar (with "All / Timer only", study.filter.*, in its panel
// and the "was" line), the entry "Study" (study.start; hidden while a session runs: the timer bar is there), two tiles
// (the time of the period, per school day, each with "was"), By subject (time only), the Trend card's buckets as bars of
// time, By day (sessions, estimates with ≈, batches without time), the note. Time is never set against marks (6.7);
// the copy is neutral: no praise, no blame.

export function StudyScreen() {
  const t = useT();
  const navigate = useNavigate();
  const ds = dateStyle();
  const locale = intlLocale();
  const { studentId = '' } = useParams();
  const tz = useSchoolTz(studentId);
  const today = todayIn(tz);
  const { kind, offset } = usePeriod();
  const { onlyTimer, setOnlyTimer } = useStudyFilter();
  const study = useStudy(studentId, { period: kind, offset, onlyTimer });
  const periods = usePeriods(studentId);
  const termKind = periods.data?.terms[0]?.termKind ?? null;
  const running = !!useStudyCurrent(studentId).data;
  const [starting, setStarting] = useState(false);
  const s = study.data;

  const filter = (
    <>
      <span className="mt-1.5 text-label text-ink3 uppercase">{t('study.filter.title')}</span>
      <SegmentedControl
        label={t('study.filter.title')}
        value={onlyTimer ? 'timer' : 'all'}
        onChange={(v) => setOnlyTimer(v === 'timer')}
        options={[
          { value: 'all', label: t('study.filter.all') },
          { value: 'timer', label: t('study.filter.timer') },
        ]}
      />
    </>
  );

  const was = (sec: number | null) =>
    sec ? <b className="font-bold text-ink2">{t('stat.was', { value: duration(t, sec) })}</b> : null;
  const perDay = s && s.schoolDays ? s.totalSec / s.schoolDays : null;
  const prevPerDay = s && s.prevTotalSec != null && s.prevSchoolDays ? s.prevTotalSec / s.prevSchoolDays : null;
  const maxSubject = Math.max(1, ...(s?.bySubject.map((x) => x.sec) ?? []));

  return (
    <Frame studentId={studentId}>
      <ScreenHeader title={t('screen.study')} studentId={studentId} back />
      <Body>
        <ContextBar
          studentId={studentId}
          compare
          own={{
            on: onlyTimer ? 1 : 0,
            reset: () => setOnlyTimer(false),
            label: onlyTimer ? t('study.filter.on') : null,
            control: filter,
          }}
        />
        {!running && (
          <button
            type="button"
            onClick={() => setStarting(true)}
            className="flex w-full items-center gap-3 rounded-lg bg-surface px-3.5 py-2.5 text-left shadow-card"
          >
            <span className="grid size-8 flex-none place-items-center rounded-[9px] bg-accent-soft text-accent">
              <PlayIcon size={18} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <b className="text-[14px]">{t('study.start')}</b>
              <span className="text-[12.5px] text-ink3">{t('study.startSub')}</span>
            </span>
            <ChevIcon className="flex-none text-ink3" />
          </button>
        )}
        {s ? (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <TimeTile
                label={t('study.total')}
                value={duration(t, s.totalSec)}
                hint={s.prevTotalSec === 0 ? t('study.noPrev') : was(s.prevTotalSec)}
              />
              <TimeTile
                label={t('study.perDay')}
                value={perDay != null ? duration(t, perDay) : '—'}
                hint={was(prevPerDay)}
              />
            </div>
            {s.bySubject.length > 0 && (
              <div className="flex flex-col gap-1 rounded-lg bg-surface px-4 py-3.5 shadow-card">
                <SectionHeader title={t('study.bySubject')} note={t('study.bySubjectSub')} />
                <div className="flex flex-col">
                  {s.bySubject.map((x) => {
                    const style = x.subject ? subjectStyle(x.subject.name, x.subject.color) : NO_SUBJECT_STYLE;
                    const inner = (
                      <>
                        <Stripe subject={style} />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-[14px] font-bold">
                            {x.subject?.name ?? t('study.noSubject')}
                          </span>
                          <span className="mt-1.5 h-1.5 overflow-hidden rounded-[3px] bg-surface2">
                            <i
                              className="bg-subject block h-full"
                              style={{ width: `${Math.round((x.sec / maxSubject) * 100)}%` }}
                            />
                          </span>
                        </span>
                        <b className="text-right whitespace-nowrap">
                          {x.estimated ? '≈ ' : ''}
                          {duration(t, x.sec)}
                        </b>
                      </>
                    );
                    const cls =
                      'grid w-full grid-cols-[3px_1fr_auto] items-center gap-x-2.5 border-t border-line py-2 text-left first:border-t-0';
                    return x.subject ? (
                      <button
                        key={x.subject.id}
                        type="button"
                        style={style}
                        className={cls}
                        onClick={() => navigate(`/s/${studentId}/subjects/${x.subject!.id}`)}
                      >
                        {inner}
                      </button>
                    ) : (
                      <div key="none" style={style} className={cls}>
                        {inner}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {s.buckets.some((b) => b.sec > 0) && (
              <div className="flex flex-col gap-2 rounded-lg bg-surface px-4 py-3.5 shadow-card">
                <SectionHeader
                  title={t('stat.trend')}
                  note={t(kind === 'term' ? `stat.trend.sub.term.${termKind ?? 'other'}` : `stat.trend.sub.${kind}`)}
                />
                <StudyChart kind={kind as Kind} buckets={s.buckets} />
                <span className="text-small text-ink3">{t('study.chart.note')}</span>
              </div>
            )}
            {s.days.length ? (
              <>
                <SectionHeader title={t('study.byDay')} note={t('study.byDaySub')} />
                {s.days.map((d) => {
                  const caption = dayCaption(t, d.date, today, ds);
                  return (
                    <section key={d.date} className="flex flex-col gap-1.5">
                      <div className="flex items-baseline gap-2 pt-1.5">
                        <b className="text-[13px]">{caption.label}</b>
                        <span className="text-[12px] text-ink3">
                          {caption.date} · {d.sec ? duration(t, d.sec) : t('study.dayNoTime')}
                        </span>
                      </div>
                      <ListCard>
                        {d.items.map((item, i) => (
                          <SessionRow
                            key={item.type === 'session' ? item.id : `batch-${i}`}
                            item={item}
                            tz={tz}
                            locale={locale}
                            today={today}
                          />
                        ))}
                      </ListCard>
                    </section>
                  );
                })}
              </>
            ) : (
              <EmptyState title={t('study.empty.title')} text={t('study.empty.text')} />
            )}
            <Note>{t('study.note')}</Note>
          </>
        ) : (
          <EmptyState title={study.isError ? t('app.error') : t('app.loading')} />
        )}
      </Body>
      <StudyStartSheet studentId={studentId} open={starting} onClose={() => setStarting(false)} />
    </Frame>
  );
}

/** A tile of time: the label, the value, "was" (stat.was) under it; no arrow and no colour: time is neutral */
function TimeTile({ label, value, hint }: { label: string; value: string; hint: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-surface px-3.5 py-3 shadow-card">
      <span className="text-label text-ink3 uppercase">{label}</span>
      <span className="font-display text-[22px] leading-tight font-bold">{value}</span>
      <span className="min-h-4 text-[12px] text-ink3">{hint}</span>
    </div>
  );
}
