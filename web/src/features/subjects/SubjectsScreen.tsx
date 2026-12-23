import { inSentence } from '@marksy/i18n';
import { addDays, bandOf, shortDate } from '@marksy/core';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { SubjectRowData } from '../../api/queries';
import { usePeriods, useSubjects } from '../../api/queries';
import { Body, Frame } from '../../app/Frame';
import { BottomSheet, SheetOption } from '../../components/BottomSheet';
import { ChangeArrow } from '../../components/ChangeArrow';
import { EmptyState } from '../../components/EmptyState';
import { FinalsEntry } from '../../components/FinalsEntry';
import { DownIcon } from '../../components/icons';
import { MarkChip } from '../../components/MarkChip';
import { ContextBar } from '../../components/ContextBar';
import { useMarkFilterFor } from '../../components/MarkFilter';
import { ScreenHeader } from '../../components/ScreenHeader';
import { ListCard, Note } from '../../components/Section';
import { SubjectRow } from '../../components/SubjectRow';
import { useSimpleMode } from '../../hooks/useSimpleMode';
import { useScale, useSchoolTz } from '../../hooks/useStudent';
import { dateStyle, intlLocale, useT } from '../../i18n';
import { forPeriod, roman } from '../../lib/period';
import { todayIn } from '../../lib/time';
import type { SubjectSort } from '../../state/store';
import { FROM_SUBJECTS, PeriodScope } from '../../state/period-scope';
import { useSubjectSort, useSubjectsPeriod } from '../../state/store';
import { numbers } from '../../lib/numbers';

// Subjects (screen.subjects; docs/design.md 5.3a): the child's curriculum, every subject whatever the filter. Its own
// period, on the current term each time the tab opens it (D69). The period bar with the mark filters in its panel and
// the "was" line under it, the finals entry row, the order (a text button opening a sheet, D32), then
// one SubjectRow per subject: the last five marks of the filtered kind, the average in its band colour with the
// arrow and "was" (stat.was) (or "final I: 8", subjects.final, while a term's finals are news). Subjects without marks in the period say so and
// sort last. A class without marks (D49) lists lessons, homework and the next lesson instead, by the next lesson.

const SORTS: readonly SubjectSort[] = ['alpha', 'weak', 'strong', 'fell', 'rose'];

const AVG_TEXT = {
  critical: 'text-band-critical-fg',
  low: 'text-band-low-fg',
  good: 'text-band-good-fg',
  top: 'text-band-top-fg-text',
} as const;

export function SubjectsScreen() {
  const t = useT();
  const navigate = useNavigate();
  const { studentId = '' } = useParams();
  const scale = useScale(studentId);
  const tz = useSchoolTz(studentId);
  // Subjects' own period (D69): the tab bar puts it on the current term, Marks keeps its own
  const { kind, offset } = useSubjectsPeriod();
  const { sort: chosen, setSort } = useSubjectSort();
  // simple mode (5.7): subjects as a plain list, by name, without the order control
  const simple = useSimpleMode();
  const sort = simple ? 'alpha' : chosen;
  const filter = useMarkFilterFor(studentId);
  const list = useSubjects(studentId, { period: kind, offset }, filter.query, scale ? sort : 'alpha');
  const periods = usePeriods(studentId);
  const [sheet, setSheet] = useState(false);
  const locale = intlLocale();
  const ds = dateStyle();
  const today = todayIn(tz);
  const termKind = periods.data?.instances.term?.[0]?.termKind ?? null;
  const span = forPeriod(t, kind, termKind, locale);
  // the subject screen keeps Subjects' period, and back here it is the one chosen before
  const open = (id: string) => navigate(`/s/${studentId}/subjects/${id}`, { state: FROM_SUBJECTS });

  const marksRow = (r: SubjectRowData) => {
    const c = r.comparison;
    const avg = c?.current === 'marks' ? c.average : null;
    const band = scale && avg != null ? bandOf(scale, avg) : null;
    const was = r.final
      ? t('subjects.final', { term: roman(r.final.term.index), mark: r.final.raw })
      : c?.prevAverage != null && scale
        ? t('stat.was', { value: numbers(scale).average(c.prevAverage) })
        : null;
    return (
      <SubjectRow
        key={r.subject.id}
        subject={r.subject}
        onClick={() => open(r.subject.id)}
        lines={
          r.last.length && !filter.comments ? (
            <span className="flex gap-1">
              {[...r.last].reverse().map((m) => (
                <MarkChip key={m.id} mark={m} small />
              ))}
            </span>
          ) : (
            <span className="text-small text-ink3">
              {/* the comments filter (filter.commentsOnly) shows the teacher's comments, so the row counts them, short: the chip and the
                  navigator already say what and when (D56, design 5.3a) */}
              {filter.comments
                ? r.comments
                  ? t('subjects.comments', { count: r.comments })
                  : t('subjects.noComments')
                : t('subjects.noMarks', { span })}
            </span>
          )
        }
        right={
          <span className="flex flex-none flex-col items-end gap-0.5">
            <span
              className={`min-w-11 text-right font-display text-[22px] leading-none font-semibold tabular-nums ${band ? AVG_TEXT[band] : 'text-ink3'}`}
            >
              {avg != null && scale ? numbers(scale).average(avg) : '—'}
              {avg != null && c?.previous === 'marks' && <ChangeArrow delta={c.delta} trend={c.trend} />}
            </span>
            {was && <span className="text-[11.5px] font-semibold text-ink3 tabular-nums">{was}</span>}
          </span>
        }
      />
    );
  };

  const lessonsRow = (r: SubjectRowData) => {
    const l = r.lessons;
    const next = l?.next;
    const day = next
      ? next.date === today
        ? inSentence(t('day.today'), locale)
        : next.date === addDays(today, 1)
          ? inSentence(t('home.tomorrow'), locale)
          : shortDate(next.date, ds, { weekday: true })
      : null;
    return (
      <SubjectRow
        key={r.subject.id}
        subject={r.subject}
        onClick={() => open(r.subject.id)}
        lines={
          <>
            <span className="text-small text-ink3">
              {l?.count
                ? [
                    t('lessons.count', { count: l.count }),
                    l.homework ? t('subjects.homework', { count: l.homework }) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : t('subjects.noLessons', { span })}
            </span>
            {offset === 0 && (
              <span className="text-small text-ink3">
                {next
                  ? t('subjects.next', {
                      when: next.slot != null ? t('subjects.nextSlot', { day, slot: next.slot }) : day,
                      homework: next.homework ? ` · ${next.homework}` : '',
                    })
                  : t('subjects.noneSoon')}
              </span>
            )}
          </>
        }
      />
    );
  };

  const rows = list.data?.subjects ?? [];
  let body: React.ReactNode;
  if (!list.data) body = <EmptyState title={list.isError ? t('app.error') : t('app.loading')} />;
  else if (!rows.length) body = <EmptyState title={t('subjects.empty')} />;
  else if (!scale)
    body = (
      <>
        <Note>{t(offset === 0 ? 'subjects.noMarksNote' : 'subjects.noMarksNotePast')}</Note>
        <ListCard>{rows.map(lessonsRow)}</ListCard>
      </>
    );
  else
    body = (
      <>
        {!simple && (
          <div className="flex justify-end">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={t('subjects.sort.label')}
              onClick={() => setSheet(true)}
              className="relative flex min-h-9 items-center gap-1 px-0.5 text-[13px] font-bold text-accent after:absolute after:inset-x-0 after:-inset-y-1"
            >
              {t(`subjects.sort.${sort}`)}
              <DownIcon size={14} />
            </button>
          </div>
        )}
        <ListCard>{rows.map(marksRow)}</ListCard>
        <Note>{t(`subjects.arrowNote.${termKind ?? 'other'}`)}</Note>
        <BottomSheet open={sheet} onClose={() => setSheet(false)} label={t('subjects.sort.label')}>
          <span className="text-label text-ink3 uppercase">{t('subjects.sort.label')}</span>
          {SORTS.map((s) => (
            <SheetOption
              key={s}
              title={t(`subjects.sort.${s}`)}
              sub={s === 'alpha' ? undefined : t(`subjects.sort.${s}.sub`)}
              selected={sort === s}
              onSelect={() => {
                setSort(s);
                setSheet(false);
              }}
            />
          ))}
          <span className="text-small text-ink3">{t('subjects.sort.note')}</span>
        </BottomSheet>
      </>
    );

  return (
    <Frame studentId={studentId}>
      <ScreenHeader title={t('screen.subjects')} studentId={studentId} />
      <Body>
        <PeriodScope store={useSubjectsPeriod}>
          <ContextBar studentId={studentId} filters compare />
        </PeriodScope>
        <FinalsEntry studentId={studentId} />
        <div className={`flex flex-col gap-3 transition-opacity ${list.isPlaceholderData ? 'opacity-50' : ''}`}>
          {body}
        </div>
      </Body>
    </Frame>
  );
}
