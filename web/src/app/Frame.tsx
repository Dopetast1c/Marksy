import type { ReactNode } from 'react';
import { StudyBar } from '../components/StudyBar';
import { TabBar } from '../components/TabBar';
import { UpdatePrompt } from '../components/UpdatePrompt';

// The app column: the whole width of a phone, an opened foldable or a small tablet, centred only on a screen wider than
// layout.appMax (ux-principles D70; two-column layouts stay open, section 5), the body that scrolls (the period swipe listens on it), and at the bottom the update prompt, the timer bar of the
// child on screen (StudyBar, while a session runs) and the tab bar.

export function Frame({
  children,
  studentId,
  tabs = true,
}: {
  children: ReactNode;
  studentId: string | null;
  tabs?: boolean;
}) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-app flex-col">
      <div className="flex flex-1 flex-col">{children}</div>
      {/* the update prompt and the timer bar ride on top of the tab bar, so they stay in view while the screen scrolls */}
      <div className="sticky bottom-0 z-10">
        <UpdatePrompt />
        {studentId && <StudyBar studentId={studentId} />}
        {tabs && <TabBar studentId={studentId} />}
      </div>
    </div>
  );
}

/** The scrolling body of a screen: the period navigator's swipe works over it */
export function Body({ children }: { children: ReactNode }) {
  return (
    <main data-swipe-body className="flex flex-1 touch-pan-y flex-col gap-3.5 overflow-x-clip px-5 pb-5">
      {children}
    </main>
  );
}
