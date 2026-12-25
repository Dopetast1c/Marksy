import { useEffect, useState } from 'react';

// The drawing width of a chart (TrendCard, StudyChart): the width it is shown at, never less than the width it was
// drawn for. On a phone the chart keeps its 320 units and scales down a little as before; on a wider screen (an opened
// foldable, a tablet, ux-principles D70) the units follow the pixels, so the bars spread out and the labels keep their
// size instead of growing with the card. The ref is a callback, so a chart drawn only once its data comes is measured too.

export function useChartWidth<T extends Element>(min: number) {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(min);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setWidth(Math.max(min, Math.round(el.getBoundingClientRect().width)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, min]);
  return [setEl, width] as const;
}
