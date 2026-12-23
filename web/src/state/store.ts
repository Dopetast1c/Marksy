import type { BandRole } from '@marksy/core';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { StoredPick } from '../lib/pick';

// The app's small client state (docs/design.md 13): the child picked on this device and when, the device's
// "Always start with the last one" (pick.alwaysLast), and the periods the screens show (Marks', Subjects' own, D69).
// Switching the child never changes the screen, the period or the filters (CLAUDE.md, ScreenHeader), so the periods
// live here, not per child.

export type PeriodKind = 'week' | 'month' | 'term' | 'year';

interface DeviceState {
  pick: StoredPick | null;
  alwaysLast: boolean;
  /** remembers the choice and counts it as activity */
  choose: (id: string, now?: number) => void;
  touch: (now?: number) => void;
  forget: () => void;
  setAlwaysLast: (on: boolean) => void;
}

/** Per device, not per account (docs/design.md 4): the parent's phone and the kitchen tablet differ */
export const useDevice = create<DeviceState>()(
  persist(
    (set, get) => ({
      pick: null,
      alwaysLast: false,
      choose: (id, now = Date.now()) => set({ pick: { id, lastActive: now } }),
      touch: (now = Date.now()) => {
        const p = get().pick;
        if (p) set({ pick: { ...p, lastActive: now } });
      },
      forget: () => set({ pick: null }),
      // turning it off also forgets the child (docs/design.md 4)
      setAlwaysLast: (on) => set(on ? { alwaysLast: true } : { alwaysLast: false, pick: null }),
    }),
    { name: 'marksy.device', storage: createJSONStorage(() => localStorage) },
  ),
);

export interface PeriodState {
  kind: PeriodKind;
  offset: number;
  /** Where the screen starts and the panel's Reset (bar.reset) returns: Marks this week, Subjects the current term */
  start: PeriodKind;
  /** The kind a child without this one falls back to (a child without terms: Marks to Week, Subjects to the year) */
  fallback: PeriodKind;
  setKind: (kind: PeriodKind) => void;
  /** +1 is older, -1 newer; never past the current instance */
  step: (delta: number) => void;
  setOffset: (offset: number) => void;
}

/** Choosing a kind resets to its current instance (docs/design.md 6) */
const periodStore = (kind: PeriodKind, fallback: PeriodKind) =>
  create<PeriodState>()((set) => ({
    kind,
    offset: 0,
    start: kind,
    fallback,
    setKind: (kind) => set({ kind, offset: 0 }),
    step: (delta) => set((s) => ({ offset: Math.max(0, s.offset + delta) })),
    setOffset: (offset) => set({ offset: Math.max(0, offset) }),
  }));

export type PeriodStore = typeof usePeriod;

/** The period of Marks and Attention (screen.events), and of the subject screen reached from anywhere but Subjects */
export const usePeriod = periodStore('week', 'week');

/**
 * The period of Subjects (screen.subjects) and of the subject screen opened from it (design.md 5.3a, D69): its own, so
 * what was chosen on Marks is still there after a visit. The tab bar puts it back on the current term each time the
 * tab is opened (openSubjectsTab); a school without terms gets the school year.
 */
export const useSubjectsPeriod = periodStore('term', 'year');

/** Subjects from the tab bar: the current term, or the school year where the school has no terms */
export function openSubjectsTab(hasTerms: boolean) {
  useSubjectsPeriod.getState().setKind(hasTerms ? 'term' : 'year');
}

/**
 * The level picked on Marks' summary card (design.md 5.3): Marks' own filter, never part of the shared mark filter, so
 * Subjects and the subject screen never see it. The sheet's Reset (bar.reset) clears it with the rest.
 */
export const useMarksLevel = create<{ level: BandRole | null; setLevel: (level: BandRole | null) => void }>()(
  (set) => ({
    level: null,
    setLevel: (level) => set({ level }),
  }),
);

/**
 * "All / Timer only" (study.filter.*; design.md 5.8, 6.7): Study's own filter, whether the estimates from ticks count;
 * kept across a child switch like the other filters
 */
export const useStudyFilter = create<{ onlyTimer: boolean; setOnlyTimer: (on: boolean) => void }>()((set) => ({
  onlyTimer: false,
  setOnlyTimer: (onlyTimer) => set({ onlyTimer }),
}));

export type TagMode = 'any' | 'all';

interface MarkFilterState {
  /** "Only the teacher's comments" (filter.commentsOnly): only the teacher's comments without a mark (D56) */
  comments: boolean;
  /** Ticked tags (M6); several combine by tagMode */
  tags: string[];
  tagMode: TagMode;
  /** No filter (the sheet's Reset, bar.reset) */
  clear: () => void;
  setComments: (on: boolean) => void;
  toggleTag: (id: string) => void;
  setTagMode: (mode: TagMode) => void;
  clearTags: () => void;
}

/**
 * The mark filter (set in the period bar's sheet, docs/design.md 5.0, 5.3, D27): one piece of state for Marks,
 * Subjects and the subject screen, so moving between them never changes what is being looked at; switching the child
 * keeps it too. Comments and tags exclude each other: the comments have no tags.
 */
export const useMarkFilter = create<MarkFilterState>()((set) => ({
  comments: false,
  tags: [],
  tagMode: 'any',
  clear: () => set({ comments: false, tags: [] }),
  setComments: (on) => set(on ? { comments: true, tags: [] } : { comments: false }),
  toggleTag: (id) =>
    set((s) => ({ comments: false, tags: s.tags.includes(id) ? s.tags.filter((t) => t !== id) : [...s.tags, id] })),
  setTagMode: (tagMode) => set({ tagMode }),
  clearTags: () => set({ tags: [] }),
}));

/** The filter as the API reads it (`/marks`, `/subjects`, `/subjects/:id`, its trend) */
export function markFilterQuery(f: Pick<MarkFilterState, 'comments' | 'tags' | 'tagMode'>) {
  return {
    comments: f.comments ? ('only' as const) : ('all' as const),
    ...(f.tags.length ? { tags: f.tags.join(','), tagMode: f.tagMode } : {}),
  };
}

export type SubjectSort = 'alpha' | 'weak' | 'strong' | 'fell' | 'rose';

/** The order of Subjects (screen.subjects; design.md 5.3a): kept when the child or the period changes */
export const useSubjectSort = create<{ sort: SubjectSort; setSort: (s: SubjectSort) => void }>()((set) => ({
  sort: 'alpha',
  setSort: (sort) => set({ sort }),
}));

export type ScheduleKind = 'day' | 'week';

interface ScheduleViewState {
  kind: ScheduleKind;
  /** the day shown in Day (schedule.day); null: today */
  day: string | null;
  /** the week shown in Week (period.week): 0 this week, 1 next, -1 last */
  week: number;
  showDay: (day: string | null) => void;
  showWeek: (week: number) => void;
}

/**
 * What Timetable (screen.schedule) shows (docs/design.md 5.5): Day or Week and which one. Like the period of the marks
 * screens it survives a child switch and moving between tabs; "Whole timetable" (home.allSchedule) and the "Now" card
 * (nowCard.*) set it before opening the screen.
 */
export const useScheduleView = create<ScheduleViewState>()((set) => ({
  kind: 'day',
  day: null,
  week: 0,
  showDay: (day) => set({ kind: 'day', day }),
  showWeek: (week) => set({ kind: 'week', week }),
}));
