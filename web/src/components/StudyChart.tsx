import type { StudyPeriod } from '../api/queries';
import { useT } from '../i18n';
import { useChartWidth } from '../lib/chart-width';
import { hoursMinutes } from '../lib/duration';
import type { Kind } from '../lib/period';
import { bucketLabel } from './TrendCard';

// The time chart (docs/design.md 5.8, 6.7): the buckets of the Trend card (stat.trend, the same weeks, months or terms),
// one bar of time per bucket in the screen's accent (the app's on Study, the subject's on its screen, where the card sits
// inside `subject-accent`), the time as h:mm under the date. No split by subject and no average line: time is not
// compared with marks (6.7, "Not now").

type Bucket = StudyPeriod['buckets'][number];

/** The width the chart is drawn for; wider screens draw it at their own width (useChartWidth) */
const MIN_W = 320;
const H = 140;
const TOP = 14;
const BOTTOM = 30;
const PAD_X = 18;

export function StudyChart({ kind, buckets }: { kind: Kind; buckets: readonly Bucket[] }) {
  const t = useT();
  const [ref, W] = useChartWidth<SVGSVGElement>(MIN_W);
  const n = buckets.length;
  const barMax = (H - TOP - BOTTOM) * 0.9;
  const maxSec = Math.max(1, ...buckets.map((b) => b.sec));
  const slot = (W - PAD_X * 2) / Math.max(1, n);
  const barW = Math.min(26, slot * 0.6);
  const x = (i: number) => PAD_X + slot * (i + 0.5);
  const base = H - BOTTOM;
  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      className="block h-auto w-full overflow-visible"
      role="img"
      aria-label={t('study.chart.label')}
    >
      {buckets.map((b, i) => {
        if (!b.sec) return null;
        const h = (b.sec / maxSec) * barMax;
        return (
          <rect
            key={`bar-${i}`}
            x={x(i) - barW / 2}
            y={base - h}
            width={barW}
            height={Math.max(1.5, h)}
            rx={3}
            fill="var(--accent)"
            opacity={b.selected ? 0.9 : 0.4}
          />
        );
      })}
      {buckets.map((b, i) => {
        const cls = b.selected ? 'fill-accent' : 'fill-ink3';
        return (
          <g key={`label-${i}`}>
            <text
              x={x(i)}
              y={H - 15}
              textAnchor="middle"
              className={`${b.selected ? 'fill-accent' : 'fill-ink'} text-[10.5px] font-extrabold`}
            >
              {b.sec ? hoursMinutes(b.sec) : b.future ? '' : '–'}
            </text>
            <text x={x(i)} y={H - 3} textAnchor="middle" className={`${cls} text-[10px] font-semibold`}>
              {bucketLabel(t, kind, b, i)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
