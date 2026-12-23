import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import type { PeriodState, PeriodStore } from './store';
import { usePeriod, useSubjectsPeriod } from './store';

// Whose period the period bar (ContextBar) and its panel (PeriodSheet) show: Marks' (and Attention's), the default, or
// Subjects' own (design.md 5.0, 5.3a, D69). A screen with its own period wraps its body in a PeriodScope.

const Scope = createContext<PeriodStore>(usePeriod);

export function PeriodScope({ store, children }: { store: PeriodStore; children: ReactNode }) {
  return <Scope.Provider value={store}>{children}</Scope.Provider>;
}

/** The period of the screen this component is on */
export function useScopedPeriod(): PeriodState {
  return useContext(Scope)();
}

/** How a link into the subject screen says it comes from Subjects, so the subject keeps Subjects' period */
export const FROM_SUBJECTS = { periodScope: 'subjects' } as const;

/** The subject screen: Subjects' period when opened from Subjects, else the one of Marks */
export function useSubjectScreenStore(): PeriodStore {
  const state = useLocation().state as { periodScope?: string } | null;
  return state?.periodScope === 'subjects' ? useSubjectsPeriod : usePeriod;
}
