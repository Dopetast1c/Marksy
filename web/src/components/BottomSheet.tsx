import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { CheckIcon, CloseIcon } from './icons';

// Choices with more than four options or with explanations open a bottom sheet, never a native select (ux-principles
// D32). While a sheet is open the period swipe is off (lib/swipe.ts reads body[data-sheet-open]). `dialog` keeps the
// sheet on a phone and makes it a centred dialog on a wider screen (the photo crop, D62). `full` is the period bar's
// panel (docs/design.md 5.0, D66): the whole screen from the status bar to the bottom edge, tab bar included, with a
// sticky header (the title and a round ×), sliding up; focus stays inside it, and Esc, × and the system back gesture
// close it. Every sheet hands the focus back to what opened it.

/** Panels open now: the history entry the back gesture closes is one, whatever StrictMode runs twice */
let panelsOpen = 0;
const PANEL = 'marksyPanel';

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])';

export function BottomSheet({
  open,
  onClose,
  label,
  dialog,
  full,
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  dialog?: boolean;
  full?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  // the latest onClose without re-running the effect: a re-render must not move the focus back to the panel (a field
  // inside the sheet would lose it after every key)
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.dataset.sheetOpen = 'true';
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !full || !panel.current) return;
      // a modal panel: Tab goes round inside it
      const all = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!all.length) return;
      const first = all[0]!;
      const last = all[all.length - 1]!;
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === panel.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || at === panel.current)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', key);
    // the back gesture closes the panel, not the screen: one history entry of the same address while it is open
    const back = () => close.current();
    if (full) {
      panelsOpen++;
      if (!window.history.state?.[PANEL]) window.history.pushState({ ...window.history.state, [PANEL]: true }, '');
      window.addEventListener('popstate', back);
    }
    return () => {
      delete document.body.dataset.sheetOpen;
      window.removeEventListener('keydown', key);
      if (full) {
        window.removeEventListener('popstate', back);
        panelsOpen--;
        // closed by ×, Esc or "Done": take the entry back, unless a panel opened again at once (StrictMode)
        window.setTimeout(() => {
          if (!panelsOpen && window.history.state?.[PANEL]) window.history.back();
        });
      }
      if (opener?.isConnected) opener.focus();
    };
  }, [open, full]);
  if (!open) return null;
  // rendered at the end of <body>: a sticky parent (the period bar) must not trap it under the tab bar
  if (full)
    return createPortal(
      <div className="fixed inset-0 z-30 flex justify-center bg-ink/45">
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          tabIndex={-1}
          data-panel
          className="flex h-full w-full max-w-[560px] animate-[cbslide_.22s_ease-out] flex-col overflow-y-auto overscroll-contain bg-surface pr-[max(20px,env(safe-area-inset-right))] pl-[max(20px,env(safe-area-inset-left))] outline-none motion-reduce:animate-none"
        >
          <div className="sticky top-0 z-[3] -mx-5 flex items-center gap-3 border-b border-line bg-surface px-5 pt-[max(12px,env(safe-area-inset-top))] pb-2.5">
            <b className="flex-1 text-[20px] font-extrabold">{label}</b>
            <button
              type="button"
              aria-label={t('bar.close')}
              onClick={onClose}
              className="grid size-11 flex-none place-items-center rounded-pill bg-surface2 text-ink"
            >
              <CloseIcon size={18} />
            </button>
          </div>
          <div className="flex flex-1 flex-col pt-2">{children}</div>
        </div>
      </div>,
      document.body,
    );
  return createPortal(
    <div
      className={`fixed inset-0 z-30 flex items-end justify-center bg-ink/45 ${dialog ? 'sm:items-center sm:p-6' : ''}`}
      onClick={onClose}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`flex max-h-[88%] w-full max-w-[560px] flex-col gap-1.5 overflow-y-auto rounded-t-[24px] bg-surface px-5 pt-2.5 pb-7 outline-none ${dialog ? 'sm:max-h-full sm:max-w-[440px] sm:rounded-[24px] sm:pt-5 sm:pb-5' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`mx-auto mb-2.5 h-1 w-10 rounded-pill bg-line ${dialog ? 'sm:hidden' : ''}`} />
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** One row of a sheet: two lines on the left, a value and a check on the right */
export function SheetOption({
  title,
  sub,
  value,
  selected,
  onSelect,
}: {
  title: string;
  sub?: string;
  value?: string;
  selected?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-3 py-2.5 text-left"
      onClick={onSelect}
      aria-pressed={selected}
    >
      <span className="flex-1">
        <b className="block">{title}</b>
        {sub && <span className="text-small text-ink3">{sub}</span>}
      </span>
      {value && <span className="text-small text-ink3">{value}</span>}
      {selected && <CheckIcon size={22} className="text-accent" />}
    </button>
  );
}
