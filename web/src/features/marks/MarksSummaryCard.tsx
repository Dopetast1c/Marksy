import { inSentence } from '@marksy/i18n';
import type { BandRole, GradingScale } from '@marksy/core';
import type { TFunction } from 'i18next';
import type { MarksSummary } from '../../api/queries';
import { useMarksSummary } from '../../api/queries';
import { LevelBar } from '../../components/LevelBar';
import { useMarkFilterFor } from '../../components/MarkFilter';
import { VerdictBadge } from '../../components/Verdict';
import { boldIn, upperFirst, VerdictValue } from '../../components/VerdictValue';
import { useScale } from '../../hooks/useStudent';
import { intlLocale, useT } from '../../i18n';
import { numbers } from '../../lib/numbers';
import { nearLabel, roman, termTitle } from '../../lib/period';
import type { Instance, Kind } from '../../lib/period';
import { useLevelFor } from './level';

// Marks' summary card (screen.marks; docs/design.md 5.3, ux-principles D69; the prototype's marksSummary): the period's
// average with the verdict against the previous period of the same kind (as on Home, core's verdictOf), two bars of the
// marks per level (this period and the one before), and one sentence on the shift by each level's share. A part of this
// period's bar filters the feed to that level (Marks' own filter, useLevelFor). The numbers come from
// GET /api/students/:id/marks/summary under the tag filter, never under the level; the card is hidden with "Only the
// teacher's comments" (filter.commentsOnly), in simple mode (5.7), for a child without marks and for a period without
// marks on either side.

type TermKind = Instance['termKind'];

/** The label of this period's bar: "this week" at the current one, else where it is from now ("3 weeks ago") */
function thisLabel(t: TFunction, kind: Kind, offset: number, termKind: TermKind, locale: string) {
  return inSentence(nearLabel(t, kind, offset, termKind), locale);
}

/** The label of the previous period's bar: "last" next to "this week", last year's term by name, else from now */
function prevLabel(t: TFunction, kind: Kind, offset: number, s: MarksSummary, termKind: TermKind, locale: string) {
  const p = s.prevPeriod;
  if (p && s.lastYear)
    return p.termIndex != null
      ? t(`marks.summary.lastYearTerm.${p.termKind ?? 'other'}`, { roman: roman(p.termIndex) })
      : termTitle(t, p);
  if (offset === 0)
    return kind === 'term' ? t(`marks.summary.prev.term.${termKind ?? 'other'}`) : t(`marks.summary.prev.${kind}`);
  return inSentence(nearLabel(t, kind, offset + 1, termKind), locale);
}

/** "Fewer excellent marks, more low and average ones." (marks.summary.shift.*), by each level's share of its period */
function shiftText(t: TFunction, shift: NonNullable<MarksSummary['shift']>, locale: string): string {
  if (!shift.top && !shift.low) return t('marks.summary.shift.same');
  const cap = (s: 'more' | 'fewer') => (s === 'more' ? 'More' : 'Fewer');
  const key = shift.top
    ? shift.low
      ? `top${cap(shift.top)}Low${cap(shift.low)}`
      : `top${cap(shift.top)}`
    : `low${cap(shift.low ?? 'more')}`;
  const low = shift.lowRoles.length > 1 ? 'criticalLow' : (shift.lowRoles[0] ?? 'critical');
  return upperFirst(
    t(`marks.summary.shift.${key}`, {
      top: t(`marks.summary.word.${shift.topRole}`),
      low: t(`marks.summary.word.${low}`),
    }),
    locale,
  );
}

export function MarksSummaryCard({
  studentId,
  kind,
  offset,
  termKind,
}: {
  studentId: string;
  kind: Kind;
  offset: number;
  termKind: TermKind;
}) {
  const t = useT();
  const scale = useScale(studentId);
  const filter = useMarkFilterFor(studentId);
  const { offered, level, setLevel, label } = useLevelFor(studentId);
  const q = useMarksSummary(studentId, { period: kind, offset }, filter.query);
  const s = q.data?.summary;
  if (!scale || !offered || filter.comments || !s || (!s.count && !s.prev?.count)) return null;
  return (
    <SummaryBody
      t={t}
      scale={scale}
      s={s}
      kind={kind}
      offset={offset}
      termKind={termKind}
      filtered={filter.tags.length > 0}
      level={level}
      levelLabel={label}
      setLevel={setLevel}
      dim={q.isPlaceholderData}
    />
  );
}

function SummaryBody({
  t,
  scale,
  s,
  kind,
  offset,
  termKind,
  filtered,
  level,
  levelLabel,
  setLevel,
  dim,
}: {
  t: TFunction;
  scale: GradingScale;
  s: MarksSummary;
  kind: Kind;
  offset: number;
  termKind: TermKind;
  filtered: boolean;
  level: BandRole | null;
  levelLabel: string | null;
  setLevel: (level: BandRole | null) => void;
  dim: boolean;
}) {
  const locale = intlLocale();
  const n = numbers(scale);
  const prev = s.prev;
  const was = prev?.count && prev.average != null ? n.average(prev.average) : null;
  const nowName = thisLabel(t, kind, offset, termKind, locale);
  const prevName = prevLabel(t, kind, offset, s, termKind, locale);
  // "this week" over the number of its marks; read aloud as "this week, 8 marks"
  const label = (text: string, count: number) => (
    <span className="flex flex-col text-[12px] leading-[1.15] font-bold text-ink3">
      <span aria-hidden="true">{text}</span>
      <b aria-hidden="true" className="text-[14px] text-ink tabular-nums">
        {count}
      </b>
      <span className="sr-only">{`${text}, ${t('marks.count', { count })}`}</span>
    </span>
  );
  return (
    <section
      aria-label={t('marks.summary.label')}
      className={`rounded-lg bg-surface px-4 py-3.5 shadow-card transition-opacity ${dim ? 'opacity-50' : ''}`}
    >
      <VerdictValue
        layout="split"
        className="mb-3"
        label={t(filtered ? 'marks.summary.averageFiltered' : 'marks.summary.average')}
        value={n.average(s.average)}
        badge={s.verdict && <VerdictBadge verdict={s.verdict} t={t} />}
        caption={
          !s.prevPeriod
            ? t('period.nothingToCompare')
            : was
              ? boldIn(t('stat.was', { value: was }), was)
              : t('marks.summary.noneBefore')
        }
      />
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-2.5 gap-y-1.5">
        {label(nowName, s.count)}
        <LevelBar
          scale={scale}
          solid={s.levels}
          name={`${nowName}, ${t('marks.count', { count: s.count })}`}
          pick={{
            on: level,
            onPick: (r) => setLevel(level === r ? null : r),
            label: (r, count) => t('marks.summary.part', { level: t(`band.${r}`), count }),
          }}
        />
        {prev && prev.count > 0 && s.prevPeriod && (
          <>
            {label(prevName, prev.count)}
            <LevelBar scale={scale} solid={prev.levels} name={prevName} />
          </>
        )}
      </div>
      {s.shift && <p className="mt-2.5 text-[14px] font-bold text-ink2">{shiftText(t, s.shift, locale)}</p>}
      {level && levelLabel ? (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-[10px] bg-accent-soft py-0.5 pr-1 pl-2.5 text-[13px] font-bold">
          <span>{levelLabel}</span>
          <button
            type="button"
            onClick={() => setLevel(null)}
            className="min-h-11 px-1.5 font-extrabold whitespace-nowrap text-accent"
          >
            {t('marks.summary.showAll')}
          </button>
        </div>
      ) : (
        <span className="mt-2 block text-[12px] text-ink3">{t('marks.summary.hint')}</span>
      )}
    </section>
  );
}
