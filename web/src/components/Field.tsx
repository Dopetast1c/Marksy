import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { CheckIcon } from './icons';

// A labelled text field of the forms (login, connect, invite), as the prototype's .field: a 13 px bold label, a
// 48 px input with a 1.5 px line border, the accent outline on focus.

export function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-bold text-ink2">{label}</span>
      <input
        {...input}
        className="min-h-12 rounded-md border-[1.5px] border-line bg-surface px-3.5 py-3 text-ink placeholder:text-ink3 focus:border-transparent focus:outline-2 focus:outline-accent"
      />
    </label>
  );
}

/** A choice of an editor's form (.opt-pill): a tick when it is on; one of several or one of many */
export function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className="flex min-h-10 items-center gap-1.5 rounded-pill bg-surface2 px-3 text-[13px] font-bold text-ink2 aria-pressed:bg-accent-soft aria-pressed:text-accent"
    >
      {on && <CheckIcon size={15} />}
      {children}
    </button>
  );
}

/** The label over a group of an editor's choices */
export function FieldLabel({ children }: { children: string }) {
  return <span className="text-[13px] font-bold text-ink2">{children}</span>;
}

/** The quiet line under a group of an editor's choices */
export function FieldHint({ children }: { children: string }) {
  return <span className="text-small text-ink3">{children}</span>;
}

/** The app's main button (.btn) and its quiet variant on the second surface (.btn.ghost) */
export function Button({
  ghost = false,
  fit = false,
  ...rest
}: {
  ghost?: boolean;
  /** as wide as its text, beside a full button (the period sheet's Reset, bar.reset) */
  fit?: boolean;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`flex min-h-12 items-center justify-center rounded-md px-4 text-[15px] font-extrabold disabled:opacity-60 ${fit ? 'flex-none' : 'w-full'} ${ghost ? 'bg-surface2 text-ink' : 'bg-accent text-accent-ink'}`}
    />
  );
}
