import { activeBands } from '@marksy/core';
import type { BandRole, GradingScale } from '@marksy/core';
import { useT } from '../i18n';

// Marks or finals per level as one bar, the best level first, the count inside each part (Home's finals card, Marks'
// summary card; design.md 5.2, 5.3). The colour is never alone: every part is wide enough for its count, and the
// level's word is read aloud. With `pick` the parts are buttons that pick one level (Marks' level filter), at least
// 44 px wide and with a 44 px tall hit area; the picked one is outlined.

export type LevelCounts = Record<BandRole, number>;

const FILL: Record<BandRole, string> = {
  critical: 'bg-band-critical-bg text-band-critical-fg',
  low: 'bg-band-low-bg text-band-low-fg',
  good: 'bg-band-good-bg text-band-good-fg',
  top: 'bg-band-top-bg text-band-top-fg',
};

const PART = 'grid place-items-center text-[12px] font-extrabold not-italic first:rounded-l-[8px] last:rounded-r-[8px]';

export function LevelBar({
  scale,
  solid,
  striped,
  name,
  pick,
}: {
  scale: GradingScale;
  solid: LevelCounts;
  /** the parts still forecast, striped (Home's finals) */
  striped?: LevelCounts | null;
  /** what the bar is about, read before its levels ("last week") */
  name?: string;
  /** the parts as buttons: the picked level, what a tap does, and how a part is named ("Only average: 5") */
  pick?: { on: BandRole | null; onPick: (role: BandRole) => void; label: (role: BandRole, count: number) => string };
}) {
  const t = useT();
  const roles = [...activeBands(scale)].reverse();
  if (pick)
    return (
      <span className="flex h-[30px] gap-0.5" role="group" aria-label={name}>
        {roles.map((r) =>
          solid[r] ? (
            <button
              key={r}
              type="button"
              aria-pressed={pick.on === r}
              aria-label={pick.label(r, solid[r])}
              onClick={() => pick.onPick(r)}
              className={`${PART} relative min-w-11 after:absolute after:inset-x-0 after:-inset-y-[7px] ${FILL[r]} ${pick.on === r ? 'shadow-[inset_0_0_0_2.5px_var(--ink)]' : ''}`}
              style={{ flex: solid[r] }}
            >
              {solid[r]}
            </button>
          ) : null,
        )}
      </span>
    );
  const part = (r: BandRole, count: number, forecast: boolean) =>
    count ? (
      <i
        key={`${r}${forecast ? 'p' : ''}`}
        className={`${PART} min-w-6 ${FILL[r]} ${forecast ? 'bg-forecast' : ''}`}
        style={{ flex: count }}
      >
        {count}
      </i>
    ) : null;
  // read aloud as the levels and their counts ("excellent 5, good 9"), the forecast parts with the posted ones
  const levels = roles
    .map((r) => [r, solid[r] + (striped?.[r] ?? 0)] as const)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${t(`band.${r}`)} ${n}`)
    .join(', ');
  return (
    <span className="flex h-[26px] gap-0.5" role="img" aria-label={name ? `${name}: ${levels}` : levels}>
      {roles.flatMap((r) => [part(r, solid[r], false), part(r, striped?.[r] ?? 0, true)])}
    </span>
  );
}
