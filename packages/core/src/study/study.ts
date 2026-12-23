import type { ISODate } from '../model/schemas';
import { addDays, weekdayOf } from '../marks/dates';
import { schoolClock } from '../marks/lesson-time';

// Study time (docs/design.md 6.7, ux-principles D48). Two pieces of arithmetic shared by the server and the app:
// - the active time of a timer session from its start, pause, resume and stop events (paused time does not count);
// - estimates from "Ready" (lesson.ready) ticks when the timer was not used: a gap of 3 to 90 minutes between two ticks
//   of one day is an estimated session for the later tick's subject; a gap under 3 minutes is a batch (a fact, never
//   minutes); a gap over 90 minutes is a break. The first tick after a break starts from the last app open of whoever
//   ticked, when that was 3 to 90 minutes before. Where a timer or a manual session overlaps a gap, the timer wins.
// Everything here is time only: nothing compares it with marks (6.7, "Not now").

/** The shortest gap between two ticks that is counted as time: closer ticks are a batch */
export const STUDY_BATCH_SEC = 3 * 60;
/** The longest gap that is still studying: a longer one is a break */
export const STUDY_BREAK_SEC = 90 * 60;
/** A stopped timer session shorter than this is kept as this long (6.7) */
export const STUDY_MIN_SEC = 60;

export type StudyEventKind = 'start' | 'pause' | 'resume' | 'stop';

/** Seconds of a timer session without its pauses, up to `now` while it runs */
export function activeSeconds(events: readonly { kind: StudyEventKind; at: Date }[], now: Date): number {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  let total = 0;
  let since: number | null = null;
  for (const e of sorted) {
    const t = e.at.getTime();
    if (e.kind === 'start' || e.kind === 'resume') {
      if (since == null) since = t;
    } else if (since != null) {
      total += t - since;
      since = null;
    }
    if (e.kind === 'stop') break;
  }
  if (since != null) total += Math.max(0, now.getTime() - since);
  return Math.max(0, Math.floor(total / 1000));
}

/** A stopped session's recorded length: its active time, at least a minute (6.7) */
export function recordedSeconds(active: number): number {
  return Math.max(STUDY_MIN_SEC, active);
}

/**
 * School days of [from, to] up to today: the divisor of "Per school day" (study.perDay). The weekend is the school's
 * (manifest), the holidays the child's calendar; a day still ahead is not counted.
 */
export function studySchoolDays(
  cal: { weekend: readonly number[]; holidays: readonly { start: ISODate; end: ISODate }[] },
  from: ISODate,
  to: ISODate,
  today: ISODate,
): number {
  let n = 0;
  const last = to < today ? to : today;
  for (let d = from; d <= last; d = addDays(d, 1)) {
    if (cal.weekend.includes(weekdayOf(d))) continue;
    if (cal.holidays.some((h) => d >= h.start && d <= h.end)) continue;
    n++;
  }
  return n;
}

/** A "Ready" tick as the estimates need it */
export interface StudyTick {
  lessonId: string;
  subjectId: string | null;
  at: Date;
  /** The last app open of whoever ticked, as it was at the tick; null when unknown */
  openedAt: Date | null;
}

/** A recorded session (timer or manual) that wins over an estimate it overlaps */
export interface StudySpan {
  startedAt: Date;
  endedAt: Date;
}

/** An estimated session: stored with source = inferred, shown with ≈ */
export interface InferredStudy {
  subjectId: string | null;
  lessonId: string;
  startedAt: Date;
  endedAt: Date;
  activeSec: number;
  /** The lessons whose ticks bound it: the earlier tick's (absent when it starts at an app open) and the later one's */
  from: string[];
}

/** Ticks closer than STUDY_BATCH_SEC one after another: shown as a fact, no time is estimated */
export interface TickBatch {
  date: ISODate;
  count: number;
  firstAt: Date;
  lastAt: Date;
  lessonIds: string[];
}

const overlaps = (spans: readonly StudySpan[], from: Date, to: Date) =>
  spans.some((s) => s.startedAt.getTime() < to.getTime() && s.endedAt.getTime() > from.getTime());

/** Estimates and batches from one student's ticks, by the school's days */
export function inferStudy(
  ticks: readonly StudyTick[],
  recorded: readonly StudySpan[],
  timeZone: string,
): { sessions: InferredStudy[]; batches: TickBatch[] } {
  const byDay = new Map<ISODate, StudyTick[]>();
  for (const t of ticks) {
    const day = schoolClock(t.at, timeZone).date;
    const list = byDay.get(day) ?? [];
    list.push(t);
    byDay.set(day, list);
  }
  const sessions: InferredStudy[] = [];
  const batches: TickBatch[] = [];
  for (const [date, list] of [...byDay].sort(([a], [b]) => (a < b ? -1 : 1))) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime());
    let run: StudyTick[] = [];
    const closeRun = () => {
      if (run.length > 1)
        batches.push({
          date,
          count: run.length,
          firstAt: run[0]!.at,
          lastAt: run.at(-1)!.at,
          lessonIds: run.map((x) => x.lessonId),
        });
      run = [];
    };
    list.forEach((t, i) => {
      const prev = i > 0 ? list[i - 1]! : null;
      const gap = prev ? (t.at.getTime() - prev.at.getTime()) / 1000 : null;
      if (gap != null && gap < STUDY_BATCH_SEC) {
        if (!run.length) run.push(prev!);
        run.push(t);
        return;
      }
      closeRun();
      let start: Date | null = null;
      let from: string[] = [t.lessonId];
      if (prev && gap! <= STUDY_BREAK_SEC) {
        start = prev.at;
        from = [prev.lessonId, t.lessonId];
      } else if (t.openedAt && (!prev || t.openedAt.getTime() > prev.at.getTime())) {
        const sinceOpen = (t.at.getTime() - t.openedAt.getTime()) / 1000;
        if (sinceOpen >= STUDY_BATCH_SEC && sinceOpen <= STUDY_BREAK_SEC) start = t.openedAt;
      }
      if (!start || overlaps(recorded, start, t.at)) return;
      sessions.push({
        subjectId: t.subjectId,
        lessonId: t.lessonId,
        startedAt: start,
        endedAt: t.at,
        activeSec: Math.round((t.at.getTime() - start.getTime()) / 1000),
        from,
      });
    });
    closeRun();
  }
  return { sessions, batches };
}
