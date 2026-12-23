import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useChildTags, usePeriods } from '../api/queries';
import { useSimpleMode } from '../hooks/useSimpleMode';
import { useCapabilities, useScale } from '../hooks/useStudent';
import { useSwipe } from '../hooks/useSwipe';
import { dateStyle, intlLocale, useT } from '../i18n';
import { dayOfMonth } from '../lib/calendar';
import { backLabel, nearLabel, rangeLabel, wasLine } from '../lib/period';
import type { Kind } from '../lib/period';
import { useScopedPeriod } from '../state/period-scope';
import { BottomSheet } from './BottomSheet';
import { BackIcon, DownIcon, FiltersIcon, TodayIcon } from './icons';
import { useMarkFilterFor } from './MarkFilter';
import { PeriodSheet } from './PeriodSheet';

// The period and filters bar (docs/design.md 5.0, ux-principles D66): one sticky row, the first line of the body of
// every period screen (Attention, Marks, Subjects, the subject screen, Timetable; Study sessions with M7; Home has none,
// D68). It
// replaces the kind control, the navigator with its arrows at the screen edges and the filter chips. Left to right:
// "Period and filters" (bar.button) with the number of filters on; the period chip, which says where the period is
// from now ("3 weeks ago", schedule.weeksAgo) over its range ("12–18 Oct") and opens the same sheet; only while away from
// now, the calendar glyph with today's date that comes back (bar.back.*); the two arrows together on the right, far
// from where "Back" (app.back) lives, so stepping a period never looks like leaving the screen. The arrows never move:
// the glyph appears before them. The bar owns the swipe over the body ([data-swipe-body]), which never starts on the
// bar itself ([data-no-swipe]). The kind and offset are the screen's (Marks', or Subjects' own: PeriodScope, D69), the
// tag and comment filters are shared by the mark screens, and all of them survive a child switch.

/** What the bar shows and does, whoever owns the period: the mark screens (the shared store) or Timetable */
export interface BarModel {
  /** the small line: "This week", "3 weeks ago", "Tomorrow" */
  near: string;
  /** the bold line: "12–18 Oct", "October", "Quarter I", "15 October" */
  range: string;
  /** away from the current period: the chip loses its chevron and the "back to now" glyph appears */
  away: boolean;
  /** the glyph's name: "Back to this week" (bar.back.week) */
  back: string;
  /** today's day of the month, drawn in the glyph */
  todayDay: number;
  olderOk: boolean;
  newerOk: boolean;
  /** +1 older (finger to the right), -1 newer */
  step: (delta: 1 | -1) => void;
  toNow: () => void;
}

type PeriodProps = {
  studentId: string;
  /** Marks, Subjects and the subject screen: the mark filters in the sheet (tags, comments) */
  filters?: boolean;
  /** the subject screen counts that subject's marks */
  subjectId?: string;
  /** Subjects and the subject screen show "was" (stat.was): the line under the bar says what it refers to */
  compare?: boolean;
  /** the subject screen (D45): the row continues the tinted header, rounded below, tinted while sticky */
  accent?: CSSProperties;
  /**
   * A filter of this screen alone, set outside the panel (Marks' level, design.md 5.3): the screen has filters, the
   * button's badge counts it, the panel names it and its Reset (bar.reset) clears it with the rest; `control` is set
   * inside the panel (Study's "All / Timer only")
   */
  own?: { on: number; reset: () => void; label?: string | null; control?: ReactNode };
};

type CustomProps = {
  /** Timetable: its own model, its own sheet and title ("Day and week", bar.buttonSchedule) */
  model: BarModel | null;
  title: string;
  sheet: (close: () => void) => ReactNode;
};

export function ContextBar(props: PeriodProps | CustomProps) {
  return 'model' in props ? (
    <BarRow model={props.model} title={props.title} filtersOn={0} sheet={props.sheet} />
  ) : (
    <PeriodContextBar {...props} />
  );
}

function PeriodContextBar({ studentId, filters = false, subjectId, compare = false, accent, own }: PeriodProps) {
  const t = useT();
  const ds = dateStyle();
  const periods = usePeriods(studentId);
  const { kind, offset, step, setOffset, setKind, fallback } = useScopedPeriod();
  const kinds = useMemo(() => (periods.data?.kinds ?? ['week', 'month', 'year']) as Kind[], [periods.data]);
  const list = useMemo(() => periods.data?.instances[kind] ?? [], [periods.data, kind]);
  const termKind = periods.data?.terms[0]?.termKind ?? null;
  const current = list.find((i) => i.offset === offset) ?? list[0];
  const withFilters = useHasFilters(studentId, filters);
  const f = useMarkFilterFor(studentId);
  const on = (withFilters ? f.tags.length + (f.comments ? 1 : 0) : 0) + (own?.on ?? 0);

  // a child without terms (or a kind the other child had): back to the screen's default kind (Marks: Week, Subjects:
  // the school year); an offset the kind or child does not have: the oldest one it has
  useEffect(() => {
    if (periods.data && !kinds.includes(kind)) setKind(kinds.includes(fallback) ? fallback : 'week');
  }, [periods.data, kinds, kind, setKind, fallback]);
  useEffect(() => {
    if (list.length && !list.some((i) => i.offset === offset)) setOffset(list[list.length - 1]!.offset);
  }, [list, offset, setOffset]);

  const model: BarModel | null =
    current && periods.data
      ? {
          near: nearLabel(t, kind, current.offset, termKind),
          range: rangeLabel(t, current, ds),
          away: current.offset > 0,
          back: backLabel(t, kind, termKind),
          todayDay: dayOfMonth(periods.data.today),
          olderOk: list.some((i) => i.offset === offset + 1),
          newerOk: offset > 0,
          step,
          toNow: () => setOffset(0),
        }
      : null;
  return (
    <BarRow
      model={model}
      title={withFilters || own ? t('bar.button') : t('bar.buttonPeriod')}
      filtersOn={on}
      accent={accent}
      under={
        compare && current && periods.data
          ? wasLine(t, list, current, termKind, intlLocale(), periods.data.lastYearTerm)
          : null
      }
      sheet={(close) => (
        <PeriodSheet studentId={studentId} filters={withFilters} subjectId={subjectId} own={own} onDone={close} />
      )}
    />
  );
}

/**
 * Whether this screen's sheet has mark filters: the mark screens of a child with marks, outside simple mode (5.7),
 * when the child's lessons show a tag or the diary has the teacher's comments (D56)
 */
export function useHasFilters(studentId: string, asked: boolean): boolean {
  const scale = useScale(studentId);
  const caps = useCapabilities(studentId);
  const simple = useSimpleMode();
  const want = asked && !!scale && !simple;
  const tags = useChildTags(studentId, want).data?.tags ?? [];
  return want && (tags.length > 0 || (!!caps?.behaviour && caps.behaviour !== 'none'));
}

/** The short slide of the content when the period steps (base.css); restarted on every step */
function slide(el: HTMLElement | null, from: 'older' | 'newer') {
  if (!el) return;
  delete el.dataset.slide;
  void el.offsetWidth;
  el.dataset.slide = from;
  window.clearTimeout(Number(el.dataset.slideTimer));
  el.dataset.slideTimer = String(window.setTimeout(() => delete el.dataset.slide, 400));
}

const TILE = 'h-11 rounded-[14px] bg-surface shadow-card';

function BarRow({
  model,
  title,
  filtersOn,
  accent,
  under,
  sheet,
}: {
  model: BarModel | null;
  title: string;
  filtersOn: number;
  accent?: CSSProperties;
  under?: string | null;
  sheet: (close: () => void) => ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    body.current = bar.current?.closest<HTMLElement>('[data-swipe-body]') ?? null;
  });
  const go = (delta: 1 | -1) => {
    if (!model || !((delta === 1 && model.olderOk) || (delta === -1 && model.newerOk))) return;
    model.step(delta);
    slide(body.current, delta === 1 ? 'older' : 'newer');
  };
  useSwipe(body, go);
  const close = () => setOpen(false);

  const named = filtersOn ? t('bar.buttonCount', { what: title, count: filtersOn }) : title;
  return (
    <>
      <div
        ref={bar}
        data-period-bar
        data-no-swipe
        style={accent}
        className={`sticky top-0 z-[5] -mx-5 flex items-center gap-2 px-5 ${
          accent
            ? 'subject-accent mb-1 rounded-b-[24px] bg-subject-tint pt-0 pb-3'
            : 'bg-bg pt-1.5 pb-2 after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-2.5 after:h-2.5 after:bg-linear-to-b after:from-bg after:to-transparent'
        }`}
      >
        <button
          type="button"
          aria-label={named}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className={`${TILE} relative grid w-11 flex-none place-items-center text-ink`}
        >
          <FiltersIcon size={21} />
          {filtersOn > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 h-[18px] min-w-[18px] rounded-pill bg-accent px-[5px] text-center text-[11px] leading-[18px] font-extrabold text-accent-ink"
            >
              {filtersOn}
            </span>
          )}
        </button>
        {model ? (
          <>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={t('bar.chip', { what: title, near: model.near, range: model.range })}
              onClick={() => setOpen(true)}
              className={`${TILE} flex min-w-0 flex-1 items-center gap-2 pr-2.5 pl-3 text-left`}
            >
              <span className="flex min-w-0 flex-1 flex-col leading-[1.15]">
                <span className="truncate text-[11px] font-bold text-ink3">{model.near}</span>
                <span className="truncate text-[15px] font-extrabold text-ink">{model.range}</span>
              </span>
              {!model.away && <DownIcon size={15} className="flex-none text-ink3" />}
            </button>
            {model.away && (
              <button
                type="button"
                aria-label={model.back}
                title={model.back}
                onClick={() => {
                  model.toNow();
                  slide(body.current, 'newer');
                }}
                className="grid h-11 w-11 flex-none animate-[cbpop_.18s_ease-out] place-items-center rounded-[14px] bg-accent-soft text-accent motion-reduce:animate-none"
              >
                <TodayIcon day={model.todayDay} />
              </button>
            )}
            <span className={`${TILE} flex flex-none overflow-hidden`}>
              <button
                type="button"
                aria-label={t('bar.earlier')}
                disabled={!model.olderOk}
                onClick={() => go(1)}
                className="grid w-11 place-items-center text-ink disabled:text-ink3 disabled:opacity-40"
              >
                <BackIcon size={18} />
              </button>
              <button
                type="button"
                aria-label={t('bar.later')}
                disabled={!model.newerOk}
                onClick={() => go(-1)}
                className="grid w-11 place-items-center border-l border-line text-ink disabled:text-ink3 disabled:opacity-40"
              >
                <BackIcon size={18} className="rotate-180" />
              </button>
            </span>
          </>
        ) : (
          <span className="h-11 flex-1" />
        )}
      </div>
      {under && <p className="-mt-1 mb-0.5 px-1 text-[12px] text-ink3">{under}</p>}
      <BottomSheet open={open} onClose={close} label={title} full>
        {sheet(close)}
      </BottomSheet>
    </>
  );
}
