import { activeSeconds, addDays, inferStudy, recordedSeconds, schoolClock } from '@marksy/core';
import type { ISODate, StudyEventKind } from '@marksy/core';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import { lessonPrep, lessons, studySessionEvents, studySessions } from '../db/schema';
import { fromLocal } from '../sync/time';

// Study time on the server (docs/design.md 6.7, ux-principles D48): the one running session of a student and its
// events, and the estimates from "Ready" (lesson.ready) ticks, stored as source = inferred and replaced day by day
// whenever a tick, an untick or a recorded session of that day changes (and nightly for yesterday and today). Rows are
// the child's own work (design.md 7.1): every family that follows the child sees the same time.

export type SessionRow = typeof studySessions.$inferSelect;

const dayBounds = (day: ISODate, tz: string) => ({
  from: fromLocal(day, 0, tz),
  to: fromLocal(addDays(day, 1), 0, tz),
});

/** Replace the estimates of these school-local days from the ticks and the recorded sessions of each */
export async function recomputeInferred(db: Db, studentId: string, timeZone: string, days: readonly ISODate[]) {
  for (const day of new Set(days)) {
    const { from, to } = dayBounds(day, timeZone);
    const ticks = await db
      .select({
        lessonId: lessonPrep.lessonId,
        at: lessonPrep.doneAt,
        openedAt: lessonPrep.openedAt,
        subjectId: lessons.subjectId,
      })
      .from(lessonPrep)
      .innerJoin(lessons, eq(lessons.id, lessonPrep.lessonId))
      .where(and(eq(lessonPrep.studentId, studentId), gte(lessonPrep.doneAt, from), lt(lessonPrep.doneAt, to)));
    const recorded = await db
      .select({ startedAt: studySessions.startedAt, endedAt: studySessions.endedAt })
      .from(studySessions)
      .where(
        and(
          eq(studySessions.studentId, studentId),
          ne(studySessions.source, 'inferred'),
          lt(studySessions.startedAt, to),
          or(isNull(studySessions.endedAt), gte(studySessions.endedAt, from)),
        ),
      );
    const { sessions } = inferStudy(
      ticks,
      recorded.map((r) => ({ startedAt: r.startedAt, endedAt: r.endedAt ?? to })),
      timeZone,
    );
    await db.transaction(async (tx) => {
      // an estimate ends at its tick, so the day of its end is the day it belongs to
      await tx
        .delete(studySessions)
        .where(
          and(
            eq(studySessions.studentId, studentId),
            eq(studySessions.source, 'inferred'),
            gte(studySessions.endedAt, from),
            lt(studySessions.endedAt, to),
          ),
        );
      if (sessions.length)
        await tx.insert(studySessions).values(
          sessions.map((s) => ({
            studentId,
            subjectId: s.subjectId,
            lessonId: s.lessonId,
            kind: 'homework' as const,
            source: 'inferred' as const,
            startedAt: s.startedAt,
            endedAt: s.endedAt,
            activeSec: s.activeSec,
            inferredFrom: s.from,
          })),
        );
    });
  }
}

/** The school-local day of an instant */
export const dayOf = (at: Date, timeZone: string) => schoolClock(at, timeZone).date;

/** The student's open session (running or paused), with its events */
export async function openSession(db: Db, studentId: string) {
  const [s] = await db
    .select()
    .from(studySessions)
    .where(and(eq(studySessions.studentId, studentId), isNull(studySessions.endedAt)));
  if (!s) return null;
  const events = await db
    .select({ kind: studySessionEvents.kind, at: studySessionEvents.at })
    .from(studySessionEvents)
    .where(eq(studySessionEvents.sessionId, s.id))
    .orderBy(asc(studySessionEvents.at));
  return { session: s, events };
}

type Events = { kind: StudyEventKind; at: Date }[];

/** Running unless the last event is a pause */
export const isPaused = (events: Events) => events.at(-1)?.kind === 'pause';

/** Since when the open session runs uninterrupted (its last start or resume), null while paused */
export function runningSince(events: Events): Date | null {
  const last = events.at(-1);
  return last && (last.kind === 'start' || last.kind === 'resume') ? last.at : null;
}

/** Finish the open session: its time without pauses, at least a minute; the day's estimates give way to it */
export async function stopOpen(db: Db, studentId: string, now: Date, timeZone: string) {
  const open = await openSession(db, studentId);
  if (!open) return null;
  const active = recordedSeconds(activeSeconds(open.events, now));
  const [done] = await db.transaction(async (tx) => {
    await tx.insert(studySessionEvents).values({ sessionId: open.session.id, kind: 'stop', at: now });
    return tx
      .update(studySessions)
      .set({ endedAt: now, activeSec: active, updatedAt: now })
      .where(eq(studySessions.id, open.session.id))
      .returning();
  });
  await recomputeInferred(db, studentId, timeZone, [dayOf(open.session.startedAt, timeZone), dayOf(now, timeZone)]);
  return done!;
}

/** Finished sessions that started in [from, to) of the school's days, newest first */
export async function sessionsIn(db: Db, studentId: string, timeZone: string, from: ISODate, to: ISODate) {
  return db
    .select()
    .from(studySessions)
    .where(
      and(
        eq(studySessions.studentId, studentId),
        isNotNull(studySessions.endedAt),
        gte(studySessions.startedAt, fromLocal(from, 0, timeZone)),
        lt(studySessions.startedAt, fromLocal(addDays(to, 1), 0, timeZone)),
      ),
    )
    .orderBy(desc(studySessions.startedAt));
}

/** The ticks of [from, to] of the school's days, for the batches (a batch is shown, never stored) */
export async function ticksIn(db: Db, studentId: string, timeZone: string, from: ISODate, to: ISODate) {
  return db
    .select({
      lessonId: lessonPrep.lessonId,
      at: lessonPrep.doneAt,
      openedAt: lessonPrep.openedAt,
      subjectId: lessons.subjectId,
    })
    .from(lessonPrep)
    .innerJoin(lessons, eq(lessons.id, lessonPrep.lessonId))
    .where(
      and(
        eq(lessonPrep.studentId, studentId),
        gte(lessonPrep.doneAt, fromLocal(from, 0, timeZone)),
        lt(lessonPrep.doneAt, fromLocal(addDays(to, 1), 0, timeZone)),
      ),
    );
}

/** The dates of these lessons ("for tomorrow's lesson", study.forLesson) */
export async function lessonDates(db: Db, ids: readonly string[]) {
  if (!ids.length) return new Map<string, ISODate>();
  const rows = await db
    .select({ id: lessons.id, date: lessons.date })
    .from(lessons)
    .where(inArray(lessons.id, [...ids]));
  return new Map(rows.map((r) => [r.id, r.date]));
}
