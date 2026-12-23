// The fixed rules of Home's comparisons (docs/design.md 5.2, ux-principles D68). They live with the rest of the
// grading rules (CLAUDE.md: no thresholds outside packages/core/src/grading); packages/core/src/home applies them.
// Every threshold is in scale units (scaleUnit: one by-10 point), so a scale where 1 is best gives the same verdicts.

/** The thresholds of a verdict, in scale units */
export const VERDICT = {
  /** under it: "as before" (home.verdict.same) */
  same: 0.3,
  /** under it, and over `same`: "a little better / worse" */
  clear: 0.6,
  /** the finals card compares the mean of the finals: a smaller step already counts */
  finals: 0.15,
  /** a subject's month: smaller moves are noise on two or three marks */
  month: 0.5,
} as const;

/** "Last month" on Home is the last 28 days: four whole weeks, so every weekday counts the same */
export const MONTH_DAYS = 28;

/** Under this many marks the term's average is too early to judge (home.term.early) */
export const EARLY_MARKS = 8;

/** A subject needs this many marks in the term before Home projects its final */
export const PROJECT_MIN_MARKS = 3;

/** A subject needs this many marks in the last 28 days to be in the month card */
export const MONTH_MIN_MARKS = 2;
