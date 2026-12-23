import { activeBands } from '@marksy/core';
import type { BandRole } from '@marksy/core';
import { useMarkFilterFor } from '../../components/MarkFilter';
import { useSimpleMode } from '../../hooks/useSimpleMode';
import { useScale } from '../../hooks/useStudent';
import { useT } from '../../i18n';
import { numbers } from '../../lib/numbers';
import { useMarksLevel } from '../../state/store';

// The level picked on Marks' summary card (design.md 5.3, D69) as it applies to this child: none with "Only the
// teacher's comments" (filter.commentsOnly), in simple mode (5.7: the stored filter filters nothing), for a child
// without marks, and when this child's scale has no such level (the pick survives a child switch). `label` is the
// line that names it: "Showing only good marks (7–8)" (marks.summary.only).

export function useLevelFor(studentId: string): {
  /** whether this child's Marks can have a level at all (a scale, not simple mode) */
  offered: boolean;
  level: BandRole | null;
  setLevel: (level: BandRole | null) => void;
  label: string | null;
} {
  const t = useT();
  const scale = useScale(studentId);
  const simple = useSimpleMode();
  const filter = useMarkFilterFor(studentId);
  const { level: picked, setLevel } = useMarksLevel();
  const offered = !!scale && !simple;
  const level = offered && !filter.comments && picked && activeBands(scale!).includes(picked) ? picked : null;
  const label =
    level && scale ? t('marks.summary.only', { level: t(`band.${level}`), range: numbers(scale).range(level) }) : null;
  return { offered, level, setLevel, label };
}
