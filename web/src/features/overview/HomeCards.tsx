import { activeBands, bandOf, compare } from '@marksy/core';
import type { BandRole, GradingScale } from '@marksy/core';
import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { Home } from '../../api/queries';
import { MarkChip } from '../../components/MarkChip';
import { MoreButton } from '../../components/Section';
import { verdictKey, VerdictBadge, VerdictSign } from '../../components/Verdict';
import { useT } from '../../i18n';
import { numbers } from '../../lib/numbers';
import { roman } from '../../lib/period';

// Home's cards about how things are now (tabs.home; docs/design.md 5.2, ux-principles D68; the prototype's
// homeTermCard, homeFinalsCard, homeMonthCard): the term against the term before and the last month against the one
// before; the finals the term is heading to and what is on their edge; the subjects that moved this month. Every number
// and verdict comes from GET /api/students/:id/home (core's home/home.ts); this file only lays them out. Colour appears
// only on marks and on a verdict's sign; subject names are only row labels, never inflected inside a sentence.

type HomeTerm = NonNullable<Home['term']>;
type HomeFinals = NonNullable<Home['finals']>;
type Card = HomeFinals['card'];
type TermName = NonNullable<HomeTerm['term']>;
type Prev = NonNullable<HomeFinals['prev']>;

/** "Quarter II" from the calendar's kind and number (period.termN.*) */
export const termName = (t: TFunction, n: TermName) => t(`period.termN.${n.kind}`, { roman: roman(n.index) });
const termShort = (t: TFunction, n: TermName) =>
  n.shortLabel ?? t(`period.termShortN.${n.kind}`, { roman: roman(n.index) });
/** "2025/2026" written short for a bar label: "25/26" */
const shortYear = (label: string) => label.replace(/\b\d{2}(\d{2})\b/g, '$1');

/** "in Quarter II", "in Quarter IV last year", "last year" (home.prev.*) */
function prevPhrase(t: TFunction, p: Pick<Prev, 'term' | 'lastYear'>) {
  if (!p.term) return t('home.prev.lastYear');
  const roman_ = roman(p.term.index);
  return p.lastYear
    ? t(`home.prev.lastYearTerm.${p.term.kind}`, { roman: roman_ })
    : t(`home.prev.term.${p.term.kind}`, { roman: roman_ });
}

/** The previous bar's label: "Qtr I", "Qtr IV 25/26", or the school year */
function prevBarLabel(t: TFunction, p: Prev) {
  if (!p.term) return p.yearLabel ? shortYear(p.yearLabel) : t('home.prev.lastYear');
  const short = termShort(t, p.term);
  return p.lastYear && p.yearLabel
    ? t('home.finals.lastYearBar', { term: short, year: shortYear(p.yearLabel) })
    : short;
}

/** A sentence with its number in bold: the number is found in the translated text, wherever the language puts it */
function bold(text: string, value: string): ReactNode {
  const i = value ? text.indexOf(value) : -1;
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <b className="font-bold text-ink2">{value}</b>
      {text.slice(i + value.length)}
    </>
  );
}

const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** A value of the scale on a mark's fill (a final, a projection) */
function ValueChip({ scale, value, faded = false }: { scale: GradingScale; value: number; faded?: boolean }) {
  const chip = (
    <MarkChip
      small
      mark={{ id: '', values: [value], raw: numbers(scale).value(value), kind: 'numeric', band: bandOf(scale, value) }}
    />
  );
  return faded ? <span className="opacity-45">{chip}</span> : chip;
}

function Tile({
  label,
  value,
  badge,
  caption,
}: {
  label: string;
  value: string;
  badge: ReactNode;
  caption: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5 pt-3 [&+&]:border-l [&+&]:border-line [&+&]:pl-3.5">
      <span className="text-[12.5px] font-bold text-ink3">{label}</span>
      <span className="font-display text-[34px] leading-none font-semibold tabular-nums">{value}</span>
      {badge}
      <span className="text-[12.5px] font-semibold text-ink3">{caption}</span>
    </div>
  );
}

/** The term card: the term's name, its week, what is left; the term's average against the term before, the last month */
export function TermCard({ scale, term }: { scale: GradingScale; term: HomeTerm }) {
  const t = useT();
  const n = numbers(scale);
  const name = term.term ? termName(t, term.term) : (term.yearLabel ?? t('period.thisYear'));
  const status = [
    term.ended
      ? term.kind === 'year'
        ? t('home.year.ended')
        : t('home.term.holidays')
      : term.daysLeft
        ? t('home.term.daysLeft', { count: term.daysLeft })
        : t('home.term.lastDay'),
    term.finalsPosted ? t('home.term.finalsPosted') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const prev = term.prev && term.prev.average != null ? term.prev : null;
  const prevValue = prev ? n.average(prev.average) : '';
  const m = term.month;
  const before = m.before != null ? n.average(m.before) : '';
  const monthTile = (
    <Tile
      label={t('home.term.lastMonth')}
      value={n.average(m.average)}
      badge={m.verdict && <VerdictBadge verdict={m.verdict} t={t} />}
      caption={m.before != null ? bold(t('home.month.before', { value: before }), before) : t('home.month.beforeNone')}
    />
  );
  return (
    <div className="rounded-lg bg-surface px-4 py-3.5 shadow-card" data-home="term">
      <div className="flex items-baseline justify-between gap-2">
        <b className="text-[16px]">{name}</b>
        <span className="text-[12.5px] font-bold whitespace-nowrap text-ink3">
          {t('home.term.week', { week: term.week, weeks: term.weeks })}
        </span>
      </div>
      <div className="relative mt-2 mb-1 h-1.5 overflow-hidden rounded-[3px] bg-surface2">
        <i
          className="absolute inset-y-0 left-0 rounded-[3px] bg-ink3"
          style={{ width: `${term.ended ? 100 : Math.min(100, (term.week / term.weeks) * 100)}%` }}
        />
      </div>
      <span className="text-[12.5px] font-semibold text-ink3">{status}</span>
      {term.early ? (
        <>
          <div className="mt-3 rounded-[12px] bg-surface2 px-3 py-2.5 text-[14px] font-semibold text-ink2">
            {t('home.term.early', { count: term.count })}
            {prev && (
              <>
                {' '}
                {bold(upperFirst(t('home.term.earlyPrev', { prev: prevPhrase(t, prev), value: prevValue })), prevValue)}
              </>
            )}
          </div>
          <div className="mt-3 grid grid-cols-1 border-t border-line">{monthTile}</div>
        </>
      ) : (
        <div className="mt-3 grid grid-cols-2 border-t border-line">
          <Tile
            label={
              term.term
                ? t(`home.term.average.${term.term.kind}`, { roman: roman(term.term.index) })
                : t('home.term.average.year')
            }
            value={n.average(term.average)}
            badge={term.verdict && <VerdictBadge verdict={term.verdict} t={t} />}
            caption={
              prev
                ? bold(t('home.term.compared', { prev: prevPhrase(t, prev), value: prevValue }), prevValue)
                : t('period.nothingToCompare')
            }
          />
          {monthTile}
        </div>
      )}
    </div>
  );
}

/** Finals per level as one bar, the best level first; the parts still forecast striped */
function LevelBar({
  scale,
  solid,
  striped,
}: {
  scale: GradingScale;
  solid: Card['now'];
  striped?: Card['now'] | null;
}) {
  const t = useT();
  const FILL: Record<BandRole, string> = {
    critical: 'bg-band-critical-bg text-band-critical-fg',
    low: 'bg-band-low-bg text-band-low-fg',
    good: 'bg-band-good-bg text-band-good-fg',
    top: 'bg-band-top-bg text-band-top-fg',
  };
  const part = (r: BandRole, count: number, forecast: boolean) =>
    count ? (
      <i
        key={`${r}${forecast ? 'p' : ''}`}
        className={`grid min-w-0 place-items-center overflow-hidden text-[12px] font-extrabold not-italic ${FILL[r]} ${forecast ? 'bg-forecast' : ''}`}
        style={{ flex: count }}
      >
        {count}
      </i>
    ) : null;
  // read aloud as the levels and their counts ("excellent 5, good 9"), the forecast parts with the posted ones
  const label = [...activeBands(scale)]
    .reverse()
    .map((r) => [r, solid[r] + (striped?.[r] ?? 0)] as const)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${t(`band.${r}`)} ${n}`)
    .join(', ');
  return (
    <span className="flex h-[26px] gap-0.5 overflow-hidden rounded-[8px]" role="img" aria-label={label}>
      {[...activeBands(scale)].reverse().flatMap((r) => [part(r, solid[r], false), part(r, striped?.[r] ?? 0, true)])}
    </span>
  );
}

/** The shift in words: "1 subject fewer at 9–10, 1 more below 7" (home.finals.shift.*), from the scale's levels */
function shiftText(t: TFunction, scale: GradingScale, shift: NonNullable<Card['shift']>) {
  const n = numbers(scale);
  const top = activeBands(scale).at(-1)!;
  // "below 7": the good level's edge on the side of the lower levels; a scale without a good level says only the top
  const good = scale.bands.good;
  const edge = !good
    ? null
    : scale.higherIsBetter
      ? t('home.finals.below', { value: n.value(good.from) })
      : t('home.finals.above', { value: n.value(good.to) });
  const parts = [
    shift.top > 0 && t('home.finals.shift.topMore', { count: shift.top, range: n.range(top) }),
    shift.top < 0 && t('home.finals.shift.topFewer', { count: -shift.top, range: n.range(top) }),
    edge && shift.low > 0 && t('home.finals.shift.lowMore', { count: shift.low, edge }),
    edge && shift.low < 0 && t('home.finals.shift.lowFewer', { count: -shift.low, edge }),
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : t('home.finals.shift.same');
}

function EdgeRow({
  scale,
  name,
  from,
  to,
  cond,
  faded = false,
  onClick,
}: {
  scale: GradingScale;
  name: string;
  from: number;
  to: number;
  cond: string;
  faded?: boolean;
  onClick: () => void;
}) {
  return (
    <HomeRow
      name={name}
      onClick={onClick}
      sub={cond}
      end={
        <span className="inline-flex items-center gap-[5px]">
          <ValueChip scale={scale} value={from} faded={faded} />
          <svg
            width={15}
            height={15}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-ink3"
            aria-hidden="true"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
          <ValueChip scale={scale} value={to} />
        </span>
      }
    />
  );
}

/**
 * One subject line of Home's finals and month cards (the prototype's .hrow): the name, its values on the right, an
 * optional line under it; a tap opens the subject. No hairline right under a heading.
 */
function HomeRow({ name, end, sub, onClick }: { name: string; end: ReactNode; sub?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="grid min-h-11 w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 border-t border-line py-[9px] text-left [h4+&]:border-t-0"
    >
      <b className="text-[14.5px] leading-tight" data-content="">
        {name}
      </b>
      {end}
      {sub && <span className="col-span-2 text-[12.5px] font-semibold text-ink3">{sub}</span>}
    </button>
  );
}

const H4 = ({ children }: { children: ReactNode }) => (
  <h4 className="mt-2.5 mb-0.5 flex items-center gap-2 text-[13px] font-extrabold text-ink2">{children}</h4>
);
const Rest = ({ children }: { children: ReactNode }) => (
  <p className="m-0 border-t border-line pt-2 text-[12.5px] font-semibold text-ink3">{children}</p>
);

/** One finals block: the term's finals, or the annual marks of the last term ("Year: forecast") */
function FinalsBlock({
  studentId,
  scale,
  card,
  title,
  nowLabel,
  prevLabel,
  prev,
  decides,
}: {
  studentId: string;
  scale: GradingScale;
  card: Card;
  title: string;
  /** the label of the bar of now: "Now" while forecast, the term's short name once finals are posted */
  nowLabel: string;
  prevLabel: string | null;
  /** what the verdict compares with: "in Quarter I" */
  prev: string | null;
  /** the annual block: its edge rows are "Quarter IV decides" (home.finals.decides.*), on the term's final */
  decides?: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const n = numbers(scale);
  const open = (id: string) => navigate(`/s/${studentId}/subjects/${id}`);
  const forecast = card.phase === 'forecast';
  const posted = card.phase === 'posted';
  const right = forecast
    ? t('home.finals.subjects', { count: card.count })
    : posted
      ? t('home.finals.allPosted')
      : t('home.finals.postedOf', { posted: card.postedCount, count: card.count });
  const lower = scale.higherIsBetter ? 'Lower' : 'Higher';
  const higher = scale.higherIsBetter ? 'Higher' : 'Lower';
  const kind = decides ? 'Final' : 'Next';
  const cond = (dir: string, when: number) => t(`home.finals.if${kind}Or${dir}`, { value: n.value(when) });
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h2 className="text-h2">{title}</h2>
        <span className="text-small text-ink3">{right}</span>
      </div>
      {forecast && (
        <span className="-mt-0.5 mb-3 block text-[12.5px] font-semibold text-ink3">{t('home.finals.ifStays')}</span>
      )}
      <div className={`grid grid-cols-[auto_1fr] items-center gap-x-2.5 gap-y-1.5 ${forecast ? '' : 'mt-2.5'}`}>
        <span className="text-[12.5px] font-bold whitespace-nowrap text-ink2">{nowLabel}</span>
        <LevelBar
          scale={scale}
          solid={forecast ? card.now : card.nowPosted}
          striped={forecast ? null : card.nowProjected}
        />
        {card.prev && prevLabel && (
          <>
            <span className="text-[12.5px] font-bold whitespace-nowrap text-ink2">{prevLabel}</span>
            <LevelBar scale={scale} solid={card.prev} />
          </>
        )}
      </div>
      {card.phase === 'posting' && (
        <div className="mt-1.5 flex gap-3 text-[11.5px] font-bold text-ink3">
          <span>
            <i className="mr-1 inline-block h-2.5 w-3.5 rounded-[3px] bg-band-good-fg align-[-1px]" />
            {t('home.finals.keyPosted')}
          </span>
          <span>
            <i className="bg-forecast mr-1 inline-block h-2.5 w-3.5 rounded-[3px] bg-band-good-fg align-[-1px]" />
            {t('home.finals.keyForecast')}
          </span>
        </div>
      )}
      {card.verdict && prev && card.shift && (
        <div className="mt-2.5 mb-1 flex items-start gap-2.5 border-b border-line pb-3">
          <VerdictSign tone={card.verdict.tone} arrow={card.verdict.arrow} />
          <span>
            <b className="block text-[14.5px] leading-snug">
              {t(`home.verdict.${posted ? 'final' : 'so'}.${verdictKey(card.verdict)}`, { prev })}
            </b>
            <span className="text-[12.5px] font-semibold text-ink3">{shiftText(t, scale, card.shift)}</span>
          </span>
        </div>
      )}
      {!forecast && card.hasExpected && (
        <div>
          <H4>{posted ? t('home.finals.differsPosted') : t('home.finals.differsPosting')}</H4>
          {card.differs.map((d) => (
            <EdgeRow
              key={d.subject.id}
              scale={scale}
              name={d.subject.name}
              from={d.expected}
              to={d.posted}
              faded
              cond={
                compare(scale, d.posted, d.expected) > 0 ? t('home.finals.postedHigher') : t('home.finals.postedLower')
              }
              onClick={() => open(d.subject.id)}
            />
          ))}
          {!card.differs.length ? (
            <Rest>{t('home.finals.allAsExpected')}</Rest>
          ) : (
            card.asExpected > 0 && (
              <Rest>
                {t(posted ? 'home.finals.restPosted' : 'home.finals.restPosting', { count: card.asExpected })}
              </Rest>
            )
          )}
        </div>
      )}
      {!posted && (card.down.length > 0 || card.up.length > 0) && (
        <div>
          {decides ? <H4>{decides}</H4> : card.phase === 'posting' && <H4>{t('home.finals.openEdge')}</H4>}
          {card.down.length > 0 && (
            <>
              {!decides && <H4>{t('home.finals.mayDrop')}</H4>}
              {card.down.map((r) => (
                <EdgeRow
                  key={r.subject.id}
                  scale={scale}
                  name={r.subject.name}
                  from={r.from}
                  to={r.final}
                  cond={cond(lower, r.when)}
                  onClick={() => open(r.subject.id)}
                />
              ))}
            </>
          )}
          {card.up.length > 0 && (
            <>
              {!decides && <H4>{t('home.finals.mayRise')}</H4>}
              {card.up.map((r) => (
                <EdgeRow
                  key={`up-${r.subject.id}`}
                  scale={scale}
                  name={r.subject.name}
                  from={r.from}
                  to={r.final}
                  cond={cond(higher, r.when)}
                  onClick={() => open(r.subject.id)}
                />
              ))}
            </>
          )}
        </div>
      )}
    </>
  );
}

/** The finals card: the term's finals as they stand or as posted; in the last term the annual marks too */
export function FinalsCard({
  studentId,
  scale,
  finals,
}: {
  studentId: string;
  scale: GradingScale;
  finals: HomeFinals;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { card, term, prev, annual } = finals;
  const title =
    card.phase === 'forecast'
      ? t('home.finals.forecast')
      : term
        ? t(`home.finals.title.${term.kind}`, { roman: roman(term.index) })
        : t('home.finals.title.year');
  const nowLabel = card.phase !== 'forecast' && term ? termShort(t, term) : t('home.finals.now');
  return (
    <div className="flex flex-col rounded-lg bg-surface px-4 py-3.5 shadow-card" data-home="finals">
      <FinalsBlock
        studentId={studentId}
        scale={scale}
        card={card}
        title={title}
        nowLabel={nowLabel}
        prevLabel={prev ? prevBarLabel(t, prev) : null}
        prev={prev ? prevPhrase(t, prev) : null}
      />
      {annual && term && (
        <div className="mt-4 border-t border-line pt-3" data-home="annual">
          <FinalsBlock
            studentId={studentId}
            scale={scale}
            card={annual.card}
            title={t('home.finals.yearForecast')}
            nowLabel={t('home.finals.now')}
            prevLabel={annual.lastYearLabel ? shortYear(annual.lastYearLabel) : null}
            prev={t('home.prev.lastYear')}
            decides={t(`home.finals.decides.${term.kind}`, { roman: roman(term.index) })}
          />
        </div>
      )}
      <div className="mt-2.5">
        <MoreButton onClick={() => navigate(`/s/${studentId}/finals`)}>{t('home.toFinals')}</MoreButton>
      </div>
    </div>
  );
}

/** "What changed this month": subjects whose last 28 days moved against the 28 before, three each way at most */
export function MonthCard({ studentId, month }: { studentId: string; month: NonNullable<Home['month']> }) {
  const t = useT();
  const navigate = useNavigate();
  if (!month.down.length && !month.up.length) return null;
  const rows = (list: typeof month.down) =>
    list.map((r) => (
      <HomeRow
        key={r.subject.id}
        name={r.subject.name}
        onClick={() => navigate(`/s/${studentId}/subjects/${r.subject.id}`)}
        end={
          <span className="flex max-w-[60vw] flex-wrap justify-end gap-1">
            {r.marks.map((m) => (
              <MarkChip key={m.id} mark={m} small />
            ))}
          </span>
        }
      />
    ));
  // the sign's arrow is where the averages went: down for "Dropped" on a scale where 10 is best, up where 1 is best
  const heading = (list: typeof month.down, text: string, first: boolean) => (
    <h4 className={`mb-0.5 flex items-center gap-2 text-[13px] font-extrabold text-ink2 ${first ? 'mt-2.5' : 'mt-3'}`}>
      <VerdictSign tone={list[0]!.verdict.tone} arrow={list[0]!.verdict.arrow} size={22} />
      {text}
    </h4>
  );
  return (
    <div className="rounded-lg bg-surface px-4 py-3.5 shadow-card" data-home="month">
      <h2 className="text-h2">{t('home.month.title')}</h2>
      {month.down.length > 0 && (
        <>
          {heading(month.down, t('home.month.down'), true)}
          {rows(month.down)}
        </>
      )}
      {month.up.length > 0 && (
        <>
          {heading(month.up, t('home.month.up'), !month.down.length)}
          {rows(month.up)}
        </>
      )}
    </div>
  );
}
