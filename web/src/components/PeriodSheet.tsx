import { addDays, bandOf, daysBetween, monthStartOf, shortRange, weekdayOf, weekStartOf } from '@marksy/core';
import type { GradingScale } from '@marksy/core';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { tagMarkCount, useChildTags, usePeriods, useTagMarkCounts } from '../api/queries';
import { useCapabilities, useScale } from '../hooks/useStudent';
import { dateStyle, intlLocale, useT } from '../i18n';
import { inHolidays, monthsBetween, monthsOf, monthWeeks, monthYear, weekdayNames, weekOffset } from '../lib/calendar';
import { numbers } from '../lib/numbers';
import { kindLabel, monthTitle, nearLabel, roman, schoolYearLabel, termTitle } from '../lib/period';
import type { Kind } from '../lib/period';
import { useScopedPeriod } from '../state/period-scope';
import { useMarkFilter } from '../state/store';
import { Button } from './Field';
import { BackIcon } from './icons';
import { TagNoteIcon } from './LessonRow';
import { useMarkFilterFor } from './MarkFilter';
import { SegmentedControl } from './SegmentedControl';
import { Switch } from './Switch';

// The sheet behind the period bar (docs/design.md 5.0): it changes the screen behind it as you tap and keeps its
// scroll. Top to bottom: quick presets (bar.quick), the kind of period, a picture that fits the kind (a month of weeks
// with a dot per mark, the school year's months as tiles, the school's own terms on a strip of the year, the school
// years), the filters this screen has, and a footer that stays at the bottom: Reset (bar.reset) and the main button,
// "Show N marks" (filter.tags.show) on the mark screens, "Done" (bar.done) elsewhere. Timetable has its own variant
// (ScheduleSheet): Day or Week, a month of days with the tags of their lessons as dots.

type Periods = NonNullable<ReturnType<typeof usePeriods>['data']>;
type Band = Periods['days'][number]['bands'][number];

const DOT: Record<NonNullable<Band> | 'none', string> = {
  critical: 'bg-band-critical-fg',
  low: 'bg-band-low-fg',
  good: 'bg-band-good-fg',
  top: 'bg-band-top-bg',
  none: 'bg-band-ok-fg',
};
const CHIP: Record<NonNullable<Band> | 'none', string> = {
  critical: 'bg-band-critical-bg text-band-critical-fg',
  low: 'bg-band-low-bg text-band-low-fg',
  good: 'bg-band-good-bg text-band-good-fg',
  top: 'bg-band-top-bg text-band-top-fg',
  none: 'bg-band-ok-bg text-band-ok-fg',
};
const PILL =
  'flex h-[34px] flex-none items-center gap-1.5 rounded-pill px-3 text-[13px] font-bold whitespace-nowrap text-ink2 shadow-[inset_0_0_0_1px_var(--line)] aria-pressed:bg-accent aria-pressed:text-accent-ink aria-pressed:shadow-none';
const TILE_ON = 'aria-pressed:bg-accent-soft aria-pressed:shadow-[inset_0_0_0_2px_var(--accent)]';

function Label({ children }: { children: ReactNode }) {
  return <span className="mt-2 text-label text-ink3 uppercase">{children}</span>;
}

/** One-tap presets in a row that scrolls sideways */
function Presets({ items }: { items: { key: string; label: string; on: boolean; pick: () => void }[] }) {
  return (
    <div data-hscroll className="-mx-5 flex gap-1.5 overflow-x-auto px-5 pb-0.5 [scrollbar-width:none]">
      {items.map((p) => (
        <button key={p.key} type="button" aria-pressed={p.on} onClick={p.pick} className={PILL}>
          {p.label}
        </button>
      ))}
    </div>
  );
}

/** The footer: at the bottom of the panel even when the content is short, and stays there while it scrolls */
function Footer({ reset, main }: { reset?: () => void; main: { label: string; onClick: () => void } }) {
  const t = useT();
  return (
    <div
      data-panel-footer
      className="sticky bottom-0 z-[1] -mx-5 mt-auto flex gap-2 border-t border-line bg-surface px-5 pt-2.5 pb-[max(22px,env(safe-area-inset-bottom))]"
    >
      {reset && (
        <Button ghost fit onClick={reset}>
          {t('bar.reset')}
        </Button>
      )}
      <Button onClick={main.onClick}>{main.label}</Button>
    </div>
  );
}

function AverageChip({ scale, value }: { scale: GradingScale | null; value: number | null }) {
  if (!scale || value == null) return null;
  return (
    <span
      className={`inline-flex h-6 min-w-6 items-center justify-center rounded-[7px] px-[5px] text-[12px] font-extrabold tabular-nums ${CHIP[bandOf(scale, value) ?? 'none']}`}
    >
      {numbers(scale).average(value)}
    </span>
  );
}

/** A month of days in rows of weeks, with arrows between months inside the calendar */
function MonthCalendar({
  month,
  setMonth,
  min,
  max,
  weekStart,
  rows,
  legend,
}: {
  month: string;
  setMonth: (m: string) => void;
  min: string;
  max: string;
  weekStart: number;
  rows: (week: string[]) => ReactNode;
  legend: ReactNode;
}) {
  const t = useT();
  const locale = intlLocale();
  const prev = monthStartOf(addDays(month, -1));
  const next = monthStartOf(addDays(month, 32));
  return (
    <div className="rounded-[16px] bg-surface2 p-2">
      <div className="flex items-center justify-between px-0.5 pb-1.5">
        <button
          type="button"
          aria-label={t('bar.prevMonth')}
          disabled={prev < min}
          onClick={() => setMonth(prev)}
          className="grid size-11 place-items-center rounded-[10px] bg-surface text-ink disabled:opacity-35"
        >
          <BackIcon size={16} />
        </button>
        <b className="text-[15px]">{monthYear(month, locale)}</b>
        <button
          type="button"
          aria-label={t('bar.nextMonth')}
          disabled={next > max}
          onClick={() => setMonth(next)}
          className="grid size-11 place-items-center rounded-[10px] bg-surface text-ink disabled:opacity-35"
        >
          <BackIcon size={16} className="rotate-180" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center" aria-hidden="true">
        {weekdayNames(locale, weekStart).map((d) => (
          <span key={d} className="py-0.5 text-[11px] font-bold text-ink3">
            {d}
          </span>
        ))}
      </div>
      {monthWeeks(month, weekStart).map((w) => rows(w))}
      <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 px-1 text-[11.5px] text-ink3">{legend}</div>
    </div>
  );
}

function LegendItem({ swatch, children }: { swatch: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      <i className={`inline-block size-2.5 rounded-[3px] ${swatch}`} />
      {children}
    </span>
  );
}

// the day number sits in a round cell of at least 28 px; today is a ring inside it
const NUMBER = 'relative inline-grid h-7 min-w-7 place-items-center rounded-pill px-1 leading-none';
const RING_OFF = 'shadow-[inset_0_0_0_2px_var(--accent)]';
const RING_ON = 'shadow-[inset_0_0_0_2px_var(--accent-ink)]';

/** One day of a calendar: the number, the holiday tint, today's ring, the dots under it */
function DayCell({
  date,
  month,
  today,
  weekend,
  holidays,
  dots,
  selected,
}: {
  date: string;
  month: string;
  today: string;
  weekend: readonly number[];
  holidays: Periods['holidays'] | undefined;
  dots: string[];
  selected: boolean;
}) {
  const quiet = date > today || weekend.includes(weekdayOf(date));
  return (
    <span
      className={`relative flex flex-col items-center gap-[3px] rounded-[10px] pt-1 pb-[3px] text-[14px] font-bold ${
        selected ? 'text-accent-ink' : quiet ? 'text-ink3' : 'text-ink'
      } ${date.slice(0, 7) !== month.slice(0, 7) ? 'opacity-45' : ''}`}
    >
      {inHolidays(holidays, date) && !selected && (
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 inset-x-[3px] rounded-[8px] bg-holiday-bg ${date > today ? 'opacity-50' : ''}`}
        />
      )}
      <span data-day-number className={`${NUMBER} ${date !== today ? '' : selected ? RING_ON : RING_OFF}`}>
        {Number(date.slice(8, 10))}
      </span>
      <span className="relative flex h-[5px] gap-0.5" aria-hidden="true">
        {dots.map((c, i) => (
          <i key={i} className={`size-[5px] rounded-pill ${selected ? 'bg-accent-ink' : c}`} />
        ))}
      </span>
    </span>
  );
}

const ROW =
  'my-px grid w-full grid-cols-7 rounded-[12px] py-[3px] text-center disabled:cursor-default aria-pressed:bg-accent';

/** Week (period.week): the month as rows, one week each; tap a row to pick it */
function WeekPicture({ p, select }: { p: Periods; select: (kind: Kind, offset: number) => void }) {
  const t = useT();
  const ds = dateStyle();
  const { kind, offset } = useScopedPeriod();
  const selected = kind === 'week' ? p.instances.week?.find((i) => i.offset === offset) : undefined;
  const [month, setMonth] = useState(monthStartOf(selected?.from ?? p.today));
  const bands = new Map(p.days.map((d) => [d.date, d.bands]));
  const withMarks = p.counts === 'marks';
  return (
    <MonthCalendar
      month={month}
      setMonth={setMonth}
      min={monthStartOf(p.schoolYear.from)}
      max={monthStartOf(p.today)}
      weekStart={p.weekStart}
      rows={(w) => {
        const o = weekOffset(p.today, p.weekStart, w[0]!);
        const ok = p.instances.week?.some((i) => i.offset === o) ?? false;
        const on = kind === 'week' && offset === o;
        return (
          <button
            key={w[0]}
            type="button"
            disabled={!ok}
            aria-pressed={on}
            aria-label={t('bar.weekOf', { range: shortRange(w[0]!, w[6]!, ds) })}
            onClick={() => select('week', o)}
            className={ROW}
          >
            {w.map((d) => (
              <DayCell
                key={d}
                date={d}
                month={month}
                today={p.today}
                weekend={p.weekend}
                holidays={p.holidays}
                selected={on}
                dots={(bands.get(d) ?? []).map((b) => DOT[b ?? 'none'])}
              />
            ))}
          </button>
        );
      }}
      legend={
        <>
          {withMarks && <LegendItem swatch="bg-band-good-fg">{t('bar.legend.mark')}</LegendItem>}
          <LegendItem swatch="bg-holiday-bg">{t('bar.legend.holidays')}</LegendItem>
        </>
      }
    />
  );
}

/** The count under a tile or a row: marks, or lessons in a year without marks; "ahead" for a period still to come */
function countText(t: ReturnType<typeof useT>, p: Periods, i: { count: number } | undefined, ahead: boolean) {
  if (ahead || !i) return t('period.ahead');
  if (p.counts === 'lessons') return i.count ? t('lessons.count', { count: i.count }) : t('period.noLessons');
  return i.count ? t('marks.count', { count: i.count }) : t('period.noMarks');
}

/** Month (period.month): the school year's months as tiles: name, then the average, then the count */
function MonthPicture({ p, scale, select }: { p: Periods; scale: GradingScale | null; select: Select }) {
  const t = useT();
  const locale = intlLocale();
  const { kind, offset } = useScopedPeriod();
  return (
    <div className="grid grid-cols-3 gap-2">
      {monthsOf(p.schoolYear.from, p.schoolYear.to).map((m) => {
        const o = monthsBetween(m, monthStartOf(p.today));
        const inst = p.instances.month?.find((i) => i.offset === o);
        return (
          <button
            key={m}
            type="button"
            disabled={!inst}
            aria-pressed={kind === 'month' && offset === o}
            onClick={() => select('month', o)}
            className={`flex min-h-[108px] flex-col gap-1.5 overflow-hidden rounded-[14px] px-2 py-[9px] text-left shadow-[inset_0_0_0_1px_var(--line)] disabled:opacity-45 ${TILE_ON}`}
          >
            <b className="truncate text-[13.5px]">{monthTitle(m, locale)}</b>
            <span className="mt-auto flex flex-col items-start gap-1 text-[11px] font-semibold text-ink3">
              <AverageChip scale={scale} value={inst?.average ?? null} />
              <span>{countText(t, p, inst, o < 0)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

type Select = (kind: Kind, offset: number) => void;

/** Term (term.*): the school year as a strip of the school's own terms and holidays with today on it, then the terms */
function TermPicture({ p, scale, select }: { p: Periods; scale: GradingScale | null; select: Select }) {
  const t = useT();
  const ds = dateStyle();
  const locale = intlLocale();
  const { kind, offset } = useScopedPeriod();
  const terms = p.terms;
  if (!terms.length) return null;
  const y0 = terms[0]!.from;
  const y1 = terms.at(-1)!.to;
  const total = daysBetween(y0, y1) + 1;
  const holidays = p.holidays.filter((h) => h.to >= y0 && h.from <= y1 && h.from > y0);
  const strip = [
    ...terms.map((x) => ({ kind: 'term' as const, from: x.from, to: x.to, term: x })),
    ...holidays.map((h) => ({ kind: 'holiday' as const, from: h.from, to: h.to, term: null })),
  ].sort((a, b) => (a.from < b.from ? -1 : 1));
  const title = (x: Periods['terms'][number]) => termTitle(t, x);
  const ok = (o: number) => o >= 0 && !!p.instances.term?.some((i) => i.offset === o);
  const monthShort = (iso: string) =>
    new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'short' }).format(new Date(`${iso}T12:00:00Z`));
  const now = daysBetween(y0, p.today) / total;
  return (
    <>
      <div className="relative mt-1.5 mb-0.5 flex h-[34px] gap-0.5">
        {strip.map((x) =>
          x.term ? (
            <button
              key={x.from}
              type="button"
              style={{ flex: daysBetween(x.from, x.to) + 1 }}
              disabled={!ok(x.term.offset)}
              aria-pressed={kind === 'term' && offset === x.term.offset}
              aria-label={title(x.term)}
              onClick={() => select('term', x.term!.offset)}
              className="grid min-w-0 place-items-center rounded-[6px] bg-surface2 text-[11px] font-extrabold text-ink2 disabled:opacity-50 aria-pressed:bg-accent aria-pressed:text-accent-ink"
            >
              {x.term.termShort ?? roman(x.term.termIndex)}
            </button>
          ) : (
            <span
              key={x.from}
              aria-hidden="true"
              style={{ flex: daysBetween(x.from, x.to) + 1 }}
              className="rounded-[6px] bg-holiday-fill opacity-70"
            />
          ),
        )}
        {now >= 0 && now <= 1 && (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 -bottom-1.5 w-0.5 rounded-[2px] bg-band-critical-fg"
            style={{ left: `${now * 100}%` }}
          />
        )}
      </div>
      <div className="flex justify-between text-[11px] font-bold text-ink3" aria-hidden="true">
        <span>{monthShort(y0)}</span>
        <span>{monthShort(y1)}</span>
      </div>
      {terms.map((x) => (
        <button
          key={x.from}
          type="button"
          disabled={!ok(x.offset)}
          aria-pressed={kind === 'term' && offset === x.offset}
          onClick={() => select('term', x.offset)}
          className={`flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left shadow-[inset_0_0_0_1px_var(--line)] disabled:opacity-45 ${TILE_ON}`}
        >
          <span className="flex flex-1 flex-col leading-[1.25]">
            <b className="text-[14.5px]">{title(x)}</b>
            <span className="text-[12px] font-semibold text-ink3">
              {shortRange(x.from, x.to, ds)}
              {x.offset === 0 && (
                <>
                  {' · '}
                  <span className="font-extrabold text-accent">{t('period.running')}</span>
                </>
              )}
              {x.offset < 0 && ` · ${t('period.ahead')}`}
            </span>
          </span>
          <AverageChip scale={scale} value={x.average} />
        </button>
      ))}
    </>
  );
}

/** Year (period.year): the school years Marksy has, as rows */
function YearPicture({ p, scale, select }: { p: Periods; scale: GradingScale | null; select: Select }) {
  const t = useT();
  const ds = dateStyle();
  const { kind, offset } = useScopedPeriod();
  return (
    <>
      {(p.instances.year ?? []).map((y) => (
        <button
          key={y.offset}
          type="button"
          aria-pressed={kind === 'year' && offset === y.offset}
          onClick={() => select('year', y.offset)}
          className={`flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left shadow-[inset_0_0_0_1px_var(--line)] ${TILE_ON}`}
        >
          <span className="flex flex-1 flex-col leading-[1.25]">
            <b className="text-[14.5px]">{schoolYearLabel(y)}</b>
            <span className="text-[12px] font-semibold text-ink3">
              {shortRange(y.from, y.end, ds)}
              {y.offset === 0 && (
                <>
                  {' · '}
                  <span className="font-extrabold text-accent">{t('period.running')}</span>
                </>
              )}
            </span>
          </span>
          <AverageChip scale={scale} value={y.average} />
        </button>
      ))}
    </>
  );
}

/** The mark filters of Marks, Subjects and the subject screen: tags with their count, any or all, comments */
function MarkFilters({ studentId, subjectId, open }: { studentId: string; subjectId?: string; open: boolean }) {
  const t = useT();
  const caps = useCapabilities(studentId);
  const store = useMarkFilter();
  const f = useMarkFilterFor(studentId);
  const { kind, offset } = useScopedPeriod();
  const tags = useChildTags(studentId).data?.tags ?? [];
  const counts = useTagMarkCounts(studentId, { period: kind, offset }, subjectId, open).data;
  const comments = !!caps?.behaviour && caps.behaviour !== 'none';
  return (
    <>
      {tags.length > 0 && (
        <>
          <Label>{t('filter.tags')}</Label>
          <div role="group" aria-label={t('filter.tags')} className="flex flex-wrap gap-1.5">
            {tags.map((x) => (
              <button
                key={x.id}
                type="button"
                aria-pressed={f.tags.includes(x.id)}
                onClick={() => store.toggleTag(x.id)}
                className={PILL}
              >
                <TagNoteIcon name={x.icon} size={14} />
                {x.name}
                {counts && (
                  <small className="text-[12px] font-extrabold opacity-70">{tagMarkCount(counts, [x.id], 'any')}</small>
                )}
              </button>
            ))}
          </div>
          {f.tags.length > 1 && (
            <>
              <SegmentedControl
                label={t('filter.tags.several')}
                value={store.tagMode}
                onChange={store.setTagMode}
                options={[
                  { value: 'any', label: t('filter.tags.any') },
                  { value: 'all', label: t('filter.tags.all') },
                ]}
              />
              <span className="text-[12px] text-ink3">
                {store.tagMode === 'all' ? t('filter.tags.allNote') : t('filter.tags.anyNote')}
              </span>
            </>
          )}
        </>
      )}
      {comments && (
        <div className="flex items-center justify-between gap-2.5 py-1">
          <span className="text-[14.5px] font-bold">{t('filter.commentsOnly')}</span>
          <Switch checked={f.comments} onChange={store.setComments} label={t('filter.commentsOnly')} />
        </div>
      )}
    </>
  );
}

/** The period sheet of Attention, Marks, Subjects and the subject screen */
export function PeriodSheet({
  studentId,
  filters,
  subjectId,
  own,
  onDone,
}: {
  studentId: string;
  filters: boolean;
  subjectId?: string;
  /**
   * The screen's own filter (Marks' level, design.md 5.3): named among the filters while it is on, with "Show all"
   * (marks.summary.showAll), and cleared by Reset (bar.reset) with the rest. `control`: set inside the panel (Study's
   * "All / Timer only", study.filter.*)
   */
  own?: { on: number; reset: () => void; label?: string | null; control?: ReactNode } | undefined;
  onDone: () => void;
}) {
  const t = useT();
  const periods = usePeriods(studentId);
  const scale = useScale(studentId);
  const { kind, offset, setKind, setOffset, start, fallback } = useScopedPeriod();
  const store = useMarkFilter();
  const f = useMarkFilterFor(studentId);
  const counts = useTagMarkCounts(studentId, { period: kind, offset }, subjectId, filters).data;
  const p = periods.data;
  if (!p) return <span className="text-ink3">{t('app.loading')}</span>;
  const kinds = p.kinds as Kind[];
  const termKind = p.terms[0]?.termKind ?? null;
  const select: Select = (k, o) => {
    if (k !== kind) setKind(k);
    setOffset(o);
  };
  // a preset is offered only when the child has that instance (no "Last week" in the first week of the year, no term
  // preset without terms)
  const preset = (k: Kind, o: number, label: string) =>
    kinds.includes(k) && p.instances[k]?.some((i) => i.offset === o)
      ? [{ key: `${k}:${o}`, label, on: kind === k && offset === o, pick: () => select(k, o) }]
      : [];
  const presets = [
    ...preset('week', 0, t('period.thisWeek')),
    ...preset('week', 1, t('period.lastWeek')),
    ...preset('month', 0, t('period.thisMonth')),
    ...preset('term', 0, nearLabel(t, 'term', 0, termKind)),
    ...preset('year', 0, t('period.wholeYear')),
  ];
  const shown = counts ? tagMarkCount(counts, f.tags, store.tagMode) : null;
  // the tag counts know nothing of Marks' level: with one picked the button only closes (bar.done)
  const main =
    !filters || own?.on
      ? t('bar.done')
      : f.comments
        ? t('bar.showComments')
        : shown == null
          ? t('bar.done')
          : t('filter.tags.show', { count: shown });
  return (
    <div className="flex flex-1 flex-col gap-2">
      <Label>{t('bar.quick')}</Label>
      <Presets items={presets} />
      <Label>{t('period.kind')}</Label>
      <SegmentedControl
        label={t('period.kind')}
        value={kind}
        onChange={(k) => select(k, 0)}
        options={kinds.map((k) => ({ value: k, label: kindLabel(t, k, termKind) }))}
      />
      {kind === 'week' ? (
        // a new selection shows its own month again
        <WeekPicture key={offset} p={p} select={select} />
      ) : kind === 'month' ? (
        <MonthPicture p={p} scale={scale} select={select} />
      ) : kind === 'term' ? (
        <TermPicture p={p} scale={scale} select={select} />
      ) : (
        <YearPicture p={p} scale={scale} select={select} />
      )}
      {own?.control}
      {own?.on && own.label ? (
        <div className="flex items-center justify-between gap-2 rounded-[10px] bg-accent-soft px-2.5 py-1 text-[13px] font-bold">
          <span>{own.label}</span>
          <button type="button" onClick={own.reset} className="min-h-11 font-extrabold whitespace-nowrap text-accent">
            {t('marks.summary.showAll')}
          </button>
        </div>
      ) : null}
      {filters && <MarkFilters studentId={studentId} subjectId={subjectId} open />}
      <Footer
        reset={
          filters || own
            ? () => {
                store.clear();
                store.setTagMode('any');
                own?.reset();
                // back to where the screen starts: this week on Marks, the current term on Subjects
                select(kinds.includes(start) ? start : kinds.includes(fallback) ? fallback : 'week', 0);
              }
            : undefined
        }
        main={{ label: main, onClick: onDone }}
      />
    </div>
  );
}

/** Timetable's lesson days with their tags, as GET …/schedule/days gives them */
export interface ScheduleSheetData {
  today: string;
  weekStart: number;
  weekend: readonly number[];
  days: readonly { date: string; held: number; tags: readonly ('test' | 'tag')[] }[];
  /** the school year's first day: the calendar goes back no further */
  yearFrom: string;
  holidays: Periods['holidays'] | undefined;
}

/**
 * Timetable's sheet: Day (schedule.day) or Week (period.week); presets Today, the next school day ("Tomorrow" or its
 * weekday), This week, Next week; a month of days that goes forward as far as lessons are known. In Day only days with
 * lessons can be picked, in Week a row. Dots are the tags of the day's lessons: the test tag in the low band's colour,
 * any other tag in the accent.
 */
export function ScheduleSheet({
  data,
  kind,
  day,
  week,
  setKind,
  showDay,
  showWeek,
  caption,
  onDone,
}: {
  data: ScheduleSheetData;
  kind: 'day' | 'week';
  day: string;
  week: number;
  setKind: (k: 'day' | 'week') => void;
  showDay: (d: string | null) => void;
  showWeek: (w: number) => void;
  /** "Today", "Tomorrow", "Friday" (dayCaption) */
  caption: (date: string) => string;
  onDone: () => void;
}) {
  const t = useT();
  const ds = dateStyle();
  const { today, weekStart, days } = data;
  const lessonDays = new Map(days.map((d) => [d.date, d]));
  const last = days.at(-1)?.date ?? today;
  const next = days.find((d) => d.date > today)?.date ?? null;
  const thisWeek = weekStartOf(today, weekStart);
  const selectedFrom = kind === 'day' ? day : addDays(thisWeek, 7 * week);
  // the month shown follows the selection until the calendar's own arrows move it
  const [picked, setMonth] = useState<{ month: string; at: string } | null>(null);
  const month = picked && picked.at === `${kind}:${selectedFrom}` ? picked.month : monthStartOf(selectedFrom);
  const reachable = (from: string) =>
    days.some((d) => d.date >= from && d.date <= addDays(from, 6)) ||
    Array.from({ length: 7 }, (_, i) => addDays(from, i)).some((d) => inHolidays(data.holidays, d));
  const dots = (d: string) =>
    (lessonDays.get(d)?.tags ?? []).map((x) => (x === 'test' ? 'bg-band-low-fg' : 'bg-accent'));
  const presets = [
    { key: 'today', label: t('day.today'), on: kind === 'day' && day === today, pick: () => showDay(null) },
    ...(next
      ? [{ key: 'next', label: caption(next), on: kind === 'day' && day === next, pick: () => showDay(next) }]
      : []),
    { key: 'w0', label: t('period.thisWeek'), on: kind === 'week' && week === 0, pick: () => showWeek(0) },
    { key: 'w1', label: t('schedule.nextWeek'), on: kind === 'week' && week === 1, pick: () => showWeek(1) },
  ];
  const cell = (d: string, on: boolean) => (
    <DayCell
      key={d}
      date={d}
      month={month}
      today={today}
      weekend={data.weekend}
      holidays={data.holidays}
      selected={on}
      dots={dots(d)}
    />
  );
  return (
    <div className="flex flex-1 flex-col gap-2">
      <Label>{t('bar.quick')}</Label>
      <Presets items={presets} />
      <Label>{t('bar.show')}</Label>
      <SegmentedControl
        label={t('schedule.kind')}
        value={kind}
        onChange={setKind}
        options={[
          { value: 'day', label: t('schedule.day') },
          { value: 'week', label: t('period.week') },
        ]}
      />
      <MonthCalendar
        month={month}
        setMonth={(m) => setMonth({ month: m, at: `${kind}:${selectedFrom}` })}
        min={monthStartOf(data.yearFrom)}
        max={monthStartOf(last > today ? last : today)}
        weekStart={weekStart}
        rows={(w) =>
          kind === 'day' ? (
            <div key={w[0]} className="my-px grid grid-cols-7 py-[3px] text-center">
              {w.map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={!lessonDays.has(d)}
                  aria-pressed={d === day}
                  aria-label={new Intl.DateTimeFormat(ds.locale, {
                    timeZone: 'UTC',
                    day: 'numeric',
                    month: 'long',
                  }).format(new Date(`${d}T12:00:00Z`))}
                  onClick={() => showDay(d === today ? null : d)}
                  className="rounded-[10px] disabled:cursor-default aria-pressed:bg-accent"
                >
                  {cell(d, d === day)}
                </button>
              ))}
            </div>
          ) : (
            <button
              key={w[0]}
              type="button"
              disabled={!reachable(w[0]!)}
              aria-pressed={kind === 'week' && w[0] === selectedFrom}
              aria-label={t('bar.weekOf', { range: shortRange(w[0]!, w[6]!, ds) })}
              onClick={() => showWeek(Math.round(daysBetween(thisWeek, w[0]!) / 7))}
              className={ROW}
            >
              {w.map((d) => cell(d, w[0] === selectedFrom))}
            </button>
          )
        }
        legend={
          <>
            <LegendItem swatch="bg-band-low-fg">{t('bar.legend.test')}</LegendItem>
            <LegendItem swatch="bg-accent">{t('bar.legend.tag')}</LegendItem>
            <LegendItem swatch="bg-holiday-bg">{t('bar.legend.holidays')}</LegendItem>
          </>
        }
      />
      <Footer main={{ label: t('bar.done'), onClick: onDone }} />
    </div>
  );
}
