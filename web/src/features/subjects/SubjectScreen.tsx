import { shortDate } from '@marksy/core';
import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { SubjectDetail } from '../../api/queries';
import { usePeriods, useSubject, useSubjectTrend } from '../../api/queries';
import { Body, Frame } from '../../app/Frame';
import { DistCard } from '../../components/DistCard';
import { EmptyState } from '../../components/EmptyState';
import { FinalCellView } from '../../components/FinalCell';
import { AttentionCard, HintRow } from '../../components/HintRow';
import { CommentRow } from '../../components/CommentRow';
import { CommentIcon } from '../../components/icons';
import { LessonRow } from '../../components/LessonRow';
import { MarkChip } from '../../components/MarkChip';
import { ContextBar } from '../../components/ContextBar';
import { useMarkFilterFor, useTagWords } from '../../components/MarkFilter';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Divider, ListCard, SectionHeader } from '../../components/Section';
import { BandCard, LessonTiles, StatTiles } from '../../components/StatBlock';
import { TrendCard } from '../../components/TrendCard';
import { useCapabilities, useScale, useSchoolTz } from '../../hooks/useStudent';
import { dateStyle, intlLocale, useT } from '../../i18n';
import { longDay, schoolYearLabel } from '../../lib/finals';
import { goalText, hintText } from '../../lib/hints';
import { forPeriod, rangeLabel, roman } from '../../lib/period';
import { roomLabel } from '../../lib/room';
import { subjectStyle } from '../../lib/subject-color';
import { PeriodScope, useSubjectScreenStore } from '../../state/period-scope';
import { SubjectStudyCard } from '../study/StudyCards';
import { SubjectSettings } from './SubjectSettings';
import { numbers } from '../../lib/numbers';

// The subject screen (docs/design.md 5.4, ux-principles D45): the header and the navigator on a tint of the subject
// colour, the screen's own controls in it; statistics, charts and mark chips never take it. First what does not depend
// on the period: "Subject settings" (subject.settings.title), "About the subject" (subject.about.title), "Worth a look"
// (subject.attention; the goal row and the hints, gone with guidance off). Then what follows the period and the
// filter: StatBlock, Distribution (stat.distribution), Trend (stat.trend), the marks and the teacher's comments of the
// period. Then "Next lessons" (subject.upcoming), and under the term divider (term.*) the term strip, which follows
// neither. A class without marks (D49): the colour only, the tiles Lessons and Homework (stat.lessons, stat.homework),
// the coming lessons.

const SEVERITY = { critical: 'critical', low: 'low', ok: 'neutral', good: 'good' } as const;

function About({ d, hasMarks }: { d: SubjectDetail; hasMarks: boolean }) {
  const t = useT();
  const locale = intlLocale();
  const s = d.subject;
  const rows: [string, ReactNode][] = [];
  if (s.teacherName) rows.push([t('subject.about.teacher'), s.teacherName]);
  if (s.groupLabel) rows.push([t('subject.about.group'), s.groupLabel]);
  if (hasMarks) rows.push([t('subject.about.level'), s.levelLabel ?? t(`subject.level.${s.level ?? 'regular'}`)]);
  if (d.week.length) {
    rows.push([t('subject.about.perWeek'), t('lessons.count', { count: d.week.length })]);
    // weekday 0 is Sunday (core's weekdayOf); 2024-01-07 was a Sunday
    const day = (w: number) =>
      new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short' }).format(
        new Date(Date.UTC(2024, 0, 7 + w, 12)),
      );
    rows.push([
      t('subject.about.when'),
      <span key="when" className="flex flex-col">
        {d.week.map((w) => (
          <span key={`${w.weekday}-${w.slot}`}>
            {[`${day(w.weekday)} ${t('subject.about.slot', { slot: w.slot })}`, roomLabel(t, w.room)]
              .filter(Boolean)
              .join(' · ')}
          </span>
        ))}
      </span>,
    ]);
  }
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-[7px] rounded-lg bg-surface px-4 py-3.5 shadow-card">
      <span className="text-label text-ink3 uppercase">{t('subject.about.title')}</span>
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[96px_1fr] gap-2.5 text-[13.5px] leading-[1.35]">
          <span className="text-ink3">{k}</span>
          <span>{v}</span>
        </div>
      ))}
    </section>
  );
}

export function SubjectScreen() {
  const t = useT();
  const navigate = useNavigate();
  const { studentId = '', subjectId = '' } = useParams();
  const scale = useScale(studentId);
  const caps = useCapabilities(studentId);
  const tz = useSchoolTz(studentId);
  // Subjects' period when opened from Subjects, else the one of Marks (D69)
  const store = useSubjectScreenStore();
  const { kind, offset } = store();
  const filter = useMarkFilterFor(studentId);
  const tagWords = useTagWords(studentId);
  const q = { period: kind, offset };
  const subject = useSubject(studentId, subjectId, q, filter.query);
  const trend = useSubjectTrend(studentId, subjectId, q, filter.query);
  const periods = usePeriods(studentId);
  const locale = intlLocale();
  const ds = dateStyle();
  const d = subject.data;
  const termKind = periods.data?.instances.term?.[0]?.termKind ?? 'other';
  const accent = d ? subjectStyle(d.subject.name, d.subject.color) : undefined;

  // "Study" (screen.study; design.md 6.7): the subject's time at the very end, under its own divider, for the bar's period
  const instance = periods.data?.instances[kind]?.find((i) => i.offset === offset);
  const study =
    caps?.lessons && instance ? (
      <div className="flex flex-col gap-3.5" style={accent}>
        <SubjectStudyCard
          studentId={studentId}
          subjectId={subjectId}
          kind={kind}
          offset={offset}
          title={rangeLabel(t, instance, ds)}
        />
      </div>
    ) : null;

  let body: ReactNode;
  if (!d) body = <EmptyState title={subject.isError ? t('app.error') : t('app.loading')} />;
  else {
    const goal = d.attention.goal && scale ? goalText(t, d.attention.goal, scale) : null;
    const hints = scale ? d.attention.hints : [];
    const upcoming = d.upcoming.length ? (
      <section className="flex flex-col gap-2">
        <Divider>{t('subject.upcoming')}</Divider>
        {d.upcoming.map((l) => {
          const day = shortDate(l.date, ds, { weekday: true });
          return (
            <Fragment key={l.id}>
              <span className="mt-0.5 text-[13px] font-extrabold text-ink2">
                {day.charAt(0).toLocaleUpperCase(locale) + day.slice(1)}
              </span>
              <div className="rounded-lg bg-surface px-4 shadow-card">
                <LessonRow studentId={studentId} lesson={l} tz={tz} compact />
              </div>
            </Fragment>
          );
        })}
      </section>
    ) : null;
    const settings = (
      <div className="subject-accent flex flex-col gap-3.5" style={accent}>
        <SubjectSettings
          studentId={studentId}
          subject={d.subject}
          settings={d.settings}
          scale={scale}
          termKind={termKind}
        />
        <About d={d} hasMarks={!!scale} />
        {(goal || hints.length > 0) && (
          <AttentionCard title={t('subject.attention')}>
            {goal && <HintRow severity={goal.tone} title={goal.title} sub={goal.sub} />}
            {scale &&
              hints.map((h) => (
                <HintRow
                  key={`${h.rule}-${h.date ?? ''}`}
                  severity={SEVERITY[h.severity]}
                  title={hintText(t, h.fact, scale, ds)}
                  sub={h.advice ? hintText(t, h.advice, scale, ds) : null}
                />
              ))}
          </AttentionCard>
        )}
      </div>
    );

    if (!scale)
      body = (
        <>
          {settings}
          {d.lessonTiles && <LessonTiles tiles={d.lessonTiles} />}
          {upcoming ?? (caps?.lessons && caps.futureTimetable && <EmptyState title={t('subject.noneSoon')} />)}
          {study}
        </>
      );
    else {
      const items = d.timeline.filter((i) => i.type === 'mark' || i.type === 'comment');
      const span = forPeriod(t, kind, termKind, locale);
      const term = d.terms.find((x) => x.from <= (periods.data?.today ?? '') && (periods.data?.today ?? '') <= x.to);
      const termFinal = term?.cell.kind === 'final' ? term.cell : null;
      body = (
        <>
          {settings}
          <StatTiles scale={scale} comparison={d.comparison} count={d.count} prevCount={d.prevCount} />
          <BandCard scale={scale} bands={d.bands} comparison={d.comparison} absences={null} prevAbsences={null} />
          <DistCard scale={scale} buckets={d.distribution} />
          {trend.data && <TrendCard scale={scale} kind={kind} buckets={trend.data.buckets} termKind={termKind} />}
          <SectionHeader title={t('subject.marks')} note={`${d.count} · ${span}`} />
          <ListCard>
            {items.length ? (
              items.map((i) =>
                i.type === 'mark' ? (
                  <div key={i.id} className="flex items-start gap-3 border-t border-line py-3 first:border-t-0">
                    <MarkChip mark={i.mark} />
                    <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                      <span className="font-bold">
                        {i.workType ? t(`workType.${i.workType}`) : shortDate(i.date, ds, { weekday: true })}
                      </span>
                      {(i.workType || i.topic) && (
                        <span className="text-small text-ink3">
                          {[i.workType ? shortDate(i.date, ds, { weekday: true }) : null, i.topic]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                      {i.comment && (
                        <span className="flex items-start gap-1.5 text-small text-ink2">
                          <CommentIcon size={14} className="mt-0.5 flex-none text-ink3" />
                          {i.comment}
                        </span>
                      )}
                    </span>
                  </div>
                ) : i.type === 'comment' ? (
                  <CommentRow key={i.id} item={i} inSubject />
                ) : null,
              )
            ) : (
              <EmptyState
                title={t('subject.noMarks')}
                text={
                  tagWords && !filter.comments
                    ? t('subject.noMarks.tags', { tags: tagWords })
                    : filter.on
                      ? t('subject.noMarks.filtered')
                      : t('subject.noMarks.period')
                }
              />
            )}
          </ListCard>
          {upcoming}
          {d.terms.length > 0 && (
            <>
              <Divider>{t(`term.${termKind}`)}</Divider>
              <p className="-mt-1.5 text-small text-ink3">{t(`subject.termNote.${termKind}`)}</p>
              <section className="flex flex-col gap-2.5 rounded-lg bg-surface px-4 py-3.5 shadow-card">
                <SectionHeader
                  title={t(`subject.byTerms.${termKind}`)}
                  note={
                    // "a new subject this year" (subject.newThisYear) only when Marksy has last year and the subject was not in it
                    d.lastYear
                      ? d.lastYear.raw
                        ? t('subject.lastYear', { year: schoolYearLabel(d.lastYear.label), mark: d.lastYear.raw })
                        : t('subject.newThisYear')
                      : undefined
                  }
                />
                {/* the strip opens Finals (finals.screen; 5.3b) */}
                <button
                  type="button"
                  aria-label={t('finals.all')}
                  onClick={() => navigate(`/s/${studentId}/finals`)}
                  className="grid gap-1.5"
                  style={{ gridTemplateColumns: `repeat(${d.terms.length + (d.year ? 1 : 0)}, minmax(0, 1fr))` }}
                >
                  {d.terms.map((x) => (
                    <span key={x.id} className="flex flex-col items-center gap-1">
                      <span className="text-label text-ink3">{roman(x.index)}</span>
                      <FinalCellView cell={x.cell} scale={scale} />
                    </span>
                  ))}
                  {d.year && (
                    <span className="flex flex-col items-center gap-1">
                      <span className="text-label text-ink3 uppercase">{t('finals.year')}</span>
                      <FinalCellView cell={d.year} scale={scale} />
                    </span>
                  )}
                </button>
                {caps?.finalMarks && term && (
                  <span className="text-small text-ink3">
                    {termFinal
                      ? t(`subject.termPosted.${termKind}`, {
                          roman: roman(term.index),
                          mark: termFinal.raw ?? '',
                          when:
                            termFinal.postedOn === periods.data?.today
                              ? t('subject.postedToday')
                              : termFinal.postedOn
                                ? longDay(termFinal.postedOn, locale)
                                : '',
                          average: term.average != null ? numbers(scale).average(term.average) : '—',
                        })
                      : t(`subject.termRunning.${termKind}`, { date: shortDate(term.to, ds) })}
                  </span>
                )}
              </section>
            </>
          )}
          {study}
        </>
      );
    }
  }

  return (
    <Frame studentId={studentId}>
      <ScreenHeader title={d?.subject.name ?? ''} titleIsData studentId={studentId} back accent={accent} />
      <Body>
        <PeriodScope store={store}>
          <ContextBar studentId={studentId} filters subjectId={subjectId} accent={accent} compare />
        </PeriodScope>
        <div className={`flex flex-col gap-3.5 transition-opacity ${subject.isPlaceholderData ? 'opacity-50' : ''}`}>
          {body}
        </div>
      </Body>
    </Frame>
  );
}
