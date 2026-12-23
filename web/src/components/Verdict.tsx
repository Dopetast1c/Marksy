import type { TFunction } from 'i18next';
import type { Home } from '../api/queries';

// A verdict on a difference (design.md 5.2, D68; core's verdictOf): the arrow says where the number went, the colour and
// the word whether that is good on the child's scale. On a scale where 1 is best a falling average is "better" (green)
// with a down arrow. Colour on Home appears only here and on marks; the word is always there, never colour alone.

export type Verdict = NonNullable<NonNullable<Home['term']>['month']['verdict']>;

const TONE = {
  better: 'bg-band-good-bg text-band-good-fg',
  worse: 'bg-band-critical-bg text-band-critical-fg',
  same: 'bg-band-ok-bg text-band-ok-fg',
} as const;

/** The verdict's word: "better", "a bit worse", "as before" (home.verdict.*) */
export const verdictKey = (v: Verdict) =>
  v.tone === 'same' ? 'same' : v.slight ? `slightly${v.tone === 'better' ? 'Better' : 'Worse'}` : v.tone;

export const verdictWord = (t: TFunction, v: Verdict) => t(`home.verdict.${verdictKey(v)}`);

export function VerdictArrow({ arrow, size = 16 }: { arrow: Verdict['arrow']; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {arrow === 'up' ? (
        <path d="M12 19V5M6 11l6-6 6 6" />
      ) : arrow === 'down' ? (
        <path d="M12 5v14M6 13l6 6 6-6" />
      ) : (
        <path d="M5 12h14" />
      )}
    </svg>
  );
}

/** The pill of a tile: arrow and word */
export function VerdictBadge({ verdict, t }: { verdict: Verdict; t: TFunction }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-pill py-[3px] pr-2.5 pl-1.5 text-[13.5px] font-extrabold whitespace-nowrap ${TONE[verdict.tone]}`}
    >
      <VerdictArrow arrow={verdict.arrow} />
      {verdictWord(t, verdict)}
    </span>
  );
}

/** The square sign before a verdict sentence or a heading ("Dropped", home.month.down) */
export function VerdictSign({
  tone,
  arrow,
  size = 26,
}: {
  tone: Verdict['tone'];
  arrow: Verdict['arrow'];
  size?: number;
}) {
  return (
    <i
      className={`grid flex-none place-items-center rounded-[8px] not-italic ${TONE[tone]}`}
      style={{ width: size, height: size }}
    >
      <VerdictArrow arrow={arrow} />
    </i>
  );
}
