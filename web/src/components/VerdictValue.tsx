import type { ReactNode } from 'react';

// A value with its verdict (design.md 5.2, 5.3; D68, D69): a small label, the number large, the verdict badge and what
// it was compared with ("was 8.2", the number in bold). Home's term and month tiles stack it; Marks' summary card puts
// the badge and the comparison on the right. The numbers and words come from the caller, the look from here.

/** A sentence with its number in bold: the number is found in the translated text, wherever the language puts it */
export function boldIn(text: string, value: string): ReactNode {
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

/** The first letter as a capital in the interface language: a sentence that starts with a placeholder */
export const upperFirst = (s: string, locale?: string) => s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);

export function VerdictValue({
  label,
  value,
  badge,
  caption,
  layout = 'stacked',
  className = '',
}: {
  label: string;
  value: string;
  badge: ReactNode;
  caption: ReactNode;
  /** stacked: one column (Home's tiles); split: the badge and the caption on the right (Marks' card) */
  layout?: 'stacked' | 'split';
  className?: string;
}) {
  const head = (
    <>
      <span className="text-[12.5px] font-bold text-ink3">{label}</span>
      <span className="font-display text-[34px] leading-none font-semibold tabular-nums">{value}</span>
    </>
  );
  const tail = <span className="text-[12.5px] font-semibold text-ink3">{caption}</span>;
  if (layout === 'split')
    return (
      <div className={`flex items-end justify-between gap-2.5 ${className}`}>
        <div className="flex min-w-0 flex-col gap-1">{head}</div>
        <div className="flex flex-col items-end gap-1">
          {badge}
          {tail}
        </div>
      </div>
    );
  return (
    <div className={`flex min-w-0 flex-col items-start gap-1.5 ${className}`}>
      {head}
      {badge}
      {tail}
    </div>
  );
}
