import {
  activeSeconds,
  addDays,
  inferStudy,
  lessonPassed,
  previousInstance,
  studySchoolDays,
  trendBuckets,
} from '@marksy/core';
import type { ISODate } from '@marksy/core';
import { and, eq, gt, inArray, isNull, min } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { lessons, studySessionEvents, studySessions, subjects } from '../db/schema';
import type { AppDeps } from '../http/context';
import { HttpError } from '../http/errors';
import { route } from '../http/route';
import { registry } from '../openapi';
import { loadChild, periodQuery, resolvePeriod } from '../students/context';
import type { ChildContext } from '../students/context';
import { lessonsIn, refOf, subjectsOf } from '../students/data';
import { tagsAhead } from '../students/events';
import {
  dayOf,
  isPaused,
  lessonDates,
  openSession,
  recomputeInferred,
  runningSince,
  sessionsIn,
  stopOpen,
  ticksIn,
} from '../study/study';
import type { SessionRow } from '../study/study';
import { lessonOut, periodOf, periodOut, subjectRef } from './read-schemas';

// Study time (docs/design.md 5.8, 6.7, 9; ux-principles D48): the timer (start, pause, resume, stop: one open session
// per student, a new start finishes the open one), sessions typed in after the fact, and the time of a period by
// subject, by bucket and by day with the batches of ticks. Time only: nothing here is compared with marks (6.7).
// Finishing a session never marks the lesson ready; a tick stops the running session of its lesson (routes/lessons).

const id = z.string().uuid();
const childParams = z.object({ id });
const kind = z.enum(['homework', 'review']);
const source = z.enum(['timer', 'inferred', 'manual']);

const sessionOut = registry.register(
  'StudySession',
  z.object({
    id: z.string(),
    /** null: "No subject" (study.noSubject) */
    subject: subjectRef.nullable(),
    /** The lesson it prepares for, and that lesson's day ("for tomorrow's lesson", study.forLesson) */
    lessonId: z.string().nullable(),
    lessonDate: z.string().nullable(),
    kind,
    /** inferred: an estimate from the ticks, shown with ≈ and a dotted bar; manual: typed in later */
    source,
    startedAt: z.date(),
    endedAt: z.date().nullable(),
    /** Seconds without pauses; for the open session, up to the moment of the answer */
    activeSec: z.number(),
  }),
);

const currentOut = sessionOut
  .extend({
    paused: z.boolean(),
    /**
     * The last start or resume while running; null while paused. Here activeSec is the time before it, and the bar
     * adds now − runningSince
     */
    runningSince: z.date().nullable(),
  })
  .nullable();

const batchOut = z.object({
  type: z.literal('batch'),
  /** The first tick of the batch */
  at: z.date(),
  count: z.number(),
  /** From the first tick to the last */
  spanSec: z.number(),
});

/** The child's subject by id (this school year or an earlier one), or 404 */
async function subjectOf(deps: AppDeps, ctx: ChildContext, subjectId: string) {
  const [s] = await deps.db
    .select({ id: subjects.id, name: subjects.name })
    .from(subjects)
    .where(and(eq(subjects.id, subjectId), eq(subjects.studentId, ctx.student.id)));
  if (!s) throw new HttpError(404, 'not_found', 'No such subject');
  return s;
}

/** The child's lesson that has not passed yet, or 404 / 409 */
async function lessonAhead(deps: AppDeps, ctx: ChildContext, lessonId: string) {
  const [l] = await deps.db
    .select()
    .from(lessons)
    .where(and(eq(lessons.id, lessonId), eq(lessons.studentId, ctx.student.id), isNull(lessons.removedAt)));
  if (!l) throw new HttpError(404, 'not_found', 'No such lesson');
  if (lessonPassed({ date: l.date, end: l.endTime }, ctx.now, ctx.timezone))
    throw new HttpError(409, 'lesson_passed', 'The lesson has passed');
  return l;
}

/** Sessions as the app shows them: the subject with its colour and the lesson's day */
async function present(deps: AppDeps, ctx: ChildContext, rows: readonly SessionRow[]) {
  const subjectIds = [...new Set(rows.map((r) => r.subjectId).filter((x): x is string => !!x))];
  const names = subjectIds.length
    ? new Map(
        (
          await deps.db
            .select({ id: subjects.id, name: subjects.name })
            .from(subjects)
            .where(inArray(subjects.id, subjectIds))
        ).map((s) => [s.id, s.name]),
      )
    : new Map<string, string>();
  const dates = await lessonDates(deps.db, [...new Set(rows.map((r) => r.lessonId).filter((x): x is string => !!x))]);
  return rows.map((r) => ({
    id: r.id,
    subject: r.subjectId && names.has(r.subjectId) ? refOf(ctx, r.subjectId, names.get(r.subjectId)!) : null,
    lessonId: r.lessonId,
    lessonDate: r.lessonId ? (dates.get(r.lessonId) ?? null) : null,
    kind: r.kind,
    source: r.source,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    activeSec: r.activeSec,
  }));
}

/** The open session as the bar shows it, or null */
async function currentOf(deps: AppDeps, ctx: ChildContext) {
  const open = await openSession(deps.db, ctx.student.id);
  if (!open) return null;
  const since = runningSince(open.events);
  // the time before the running stretch: the bar adds now − runningSince itself, second by second
  const [shown] = await present(deps, ctx, [
    { ...open.session, activeSec: activeSeconds(open.events, since ?? ctx.now) },
  ]);
  return { ...shown!, paused: isPaused(open.events), runningSince: since };
}

export function studyRoutes(deps: AppDeps): Router {
  const r = Router();
  const child = loadChild.bind(null, deps);

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/study/current',
      summary: 'The running or paused session (the timer bar, StudyBar, on every screen), or null',
      tags: ['study'],
      access: 'member',
      params: childParams,
      response: z.object({ session: currentOut }),
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => ({ session: await currentOf(deps, await child(req, params.id)) }),
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/students/:id/study/start',
      summary:
        '"Study" (study.start): start the timer for a lesson ahead, a subject or nothing in particular; an open session is finished first',
      tags: ['study'],
      access: 'member',
      params: childParams,
      body: z.object({ subjectId: id.optional(), lessonId: id.optional(), kind: kind.optional() }),
      response: z.object({ session: currentOut }),
      errors: { 404: 'No such child, subject or lesson', 409: 'The lesson has passed' },
    },
    async (req, { params, body }) => {
      const ctx = await child(req, params.id);
      const lesson = body.lessonId ? await lessonAhead(deps, ctx, body.lessonId) : null;
      const subjectId = lesson?.subjectId ?? (body.subjectId ? (await subjectOf(deps, ctx, body.subjectId)).id : null);
      await stopOpen(deps.db, ctx.student.id, ctx.now, ctx.timezone);
      await deps.db.transaction(async (tx) => {
        const [s] = await tx
          .insert(studySessions)
          .values({
            studentId: ctx.student.id,
            subjectId,
            lessonId: lesson?.id ?? null,
            kind: body.kind ?? (lesson ? 'homework' : 'review'),
            source: 'timer',
            startedAt: ctx.now,
            createdBy: ctx.userId,
          })
          .returning();
        await tx.insert(studySessionEvents).values({ sessionId: s!.id, kind: 'start', at: ctx.now });
      });
      return { session: await currentOf(deps, ctx) };
    },
  );

  for (const [action, from, to] of [
    ['pause', false, 'pause'],
    ['resume', true, 'resume'],
  ] as const) {
    route(
      r,
      {
        method: 'post',
        path: `/api/students/:id/study/${action}`,
        summary:
          action === 'pause'
            ? 'Pause the running session (study.pause): paused time does not count'
            : 'Go on with the paused session (study.resume)',
        tags: ['study'],
        access: 'member',
        params: childParams,
        response: z.object({ session: currentOut }),
        errors: { 404: 'No such child', 409: 'No session is open' },
      },
      async (req, { params }) => {
        const ctx = await child(req, params.id);
        const open = await openSession(deps.db, ctx.student.id);
        if (!open) throw new HttpError(409, 'no_session', 'No session is open');
        // pausing a paused session, or resuming a running one, changes nothing
        if (isPaused(open.events) === from)
          await deps.db.insert(studySessionEvents).values({ sessionId: open.session.id, kind: to, at: ctx.now });
        return { session: await currentOf(deps, ctx) };
      },
    );
  }

  route(
    r,
    {
      method: 'post',
      path: '/api/students/:id/study/stop',
      summary:
        '"Finish the session" (study.stop): the time is recorded, at least a minute; the lesson is not marked ready (6.7)',
      tags: ['study'],
      access: 'member',
      params: childParams,
      response: z.object({ session: sessionOut }),
      errors: { 404: 'No such child', 409: 'No session is open' },
    },
    async (req, { params }) => {
      const ctx = await child(req, params.id);
      const done = await stopOpen(deps.db, ctx.student.id, ctx.now, ctx.timezone);
      if (!done) throw new HttpError(409, 'no_session', 'No session is open');
      const [shown] = await present(deps, ctx, [done]);
      return { session: shown! };
    },
  );

  const manualBody = z.object({
    subjectId: id.nullable().optional(),
    lessonId: id.nullable().optional(),
    startedAt: z.coerce.date(),
    endedAt: z.coerce.date(),
  });

  /** A typed-in span: in the past, ending after it starts, at most 12 hours */
  function checkSpan(ctx: ChildContext, startedAt: Date, endedAt: Date) {
    const sec = (endedAt.getTime() - startedAt.getTime()) / 1000;
    if (sec < 60 || sec > 12 * 3600 || endedAt.getTime() > ctx.now.getTime())
      throw new HttpError(400, 'invalid_request', 'A session is from 1 minute to 12 hours long and has ended');
    return Math.round(sec);
  }

  route(
    r,
    {
      method: 'post',
      path: '/api/students/:id/study',
      summary: 'A session typed in after the fact (source manual, 6.7): who added it is kept, not shown',
      tags: ['study'],
      access: 'member',
      params: childParams,
      body: manualBody,
      response: z.object({ session: sessionOut }),
      errors: { 400: 'The span is not a finished session', 404: 'No such child, subject or lesson' },
    },
    async (req, { params, body }) => {
      const ctx = await child(req, params.id);
      const sec = checkSpan(ctx, body.startedAt, body.endedAt);
      let lessonId: string | null = null;
      let subjectId: string | null = body.subjectId ? (await subjectOf(deps, ctx, body.subjectId)).id : null;
      if (body.lessonId) {
        const [l] = await deps.db
          .select({ id: lessons.id, subjectId: lessons.subjectId })
          .from(lessons)
          .where(and(eq(lessons.id, body.lessonId), eq(lessons.studentId, ctx.student.id)));
        if (!l) throw new HttpError(404, 'not_found', 'No such lesson');
        lessonId = l.id;
        subjectId = l.subjectId;
      }
      const [row] = await deps.db
        .insert(studySessions)
        .values({
          studentId: ctx.student.id,
          subjectId,
          lessonId,
          kind: lessonId ? 'homework' : 'review',
          source: 'manual',
          startedAt: body.startedAt,
          endedAt: body.endedAt,
          activeSec: sec,
          createdBy: ctx.userId,
        })
        .returning();
      await recomputeInferred(deps.db, ctx.student.id, ctx.timezone, [dayOf(body.startedAt, ctx.timezone)]);
      const [shown] = await present(deps, ctx, [row!]);
      return { session: shown! };
    },
  );

  const sessionParams = z.object({ id, sessionId: id });

  /** A recorded (timer or typed-in) finished session of this child; estimates are recomputed, never edited */
  async function recordedOf(ctx: ChildContext, sessionId: string) {
    const [s] = await deps.db
      .select()
      .from(studySessions)
      .where(and(eq(studySessions.id, sessionId), eq(studySessions.studentId, ctx.student.id)));
    if (!s) throw new HttpError(404, 'not_found', 'No such session');
    if (s.source === 'inferred' || !s.endedAt)
      throw new HttpError(409, 'not_editable', 'An estimate or an open session cannot be changed here');
    return s;
  }

  route(
    r,
    {
      method: 'patch',
      path: '/api/students/:id/study/:sessionId',
      summary: 'Correct a typed-in session (6.7): its subject, start and end',
      tags: ['study'],
      access: 'member',
      params: sessionParams,
      body: manualBody.partial(),
      response: z.object({ session: sessionOut }),
      errors: {
        400: 'The span is not a finished session',
        404: 'No such child, session or subject',
        409: 'Only a session typed in can be corrected',
      },
    },
    async (req, { params, body }) => {
      const ctx = await child(req, params.id);
      const s = await recordedOf(ctx, params.sessionId);
      if (s.source !== 'manual') throw new HttpError(409, 'not_editable', 'Only a session typed in can be corrected');
      const startedAt = body.startedAt ?? s.startedAt;
      const endedAt = body.endedAt ?? s.endedAt!;
      const sec = checkSpan(ctx, startedAt, endedAt);
      const subjectId =
        body.subjectId === undefined
          ? s.subjectId
          : body.subjectId === null
            ? null
            : (await subjectOf(deps, ctx, body.subjectId)).id;
      const [row] = await deps.db
        .update(studySessions)
        .set({ startedAt, endedAt, activeSec: sec, subjectId, updatedAt: ctx.now })
        .where(eq(studySessions.id, s.id))
        .returning();
      await recomputeInferred(deps.db, ctx.student.id, ctx.timezone, [
        dayOf(s.startedAt, ctx.timezone),
        dayOf(startedAt, ctx.timezone),
      ]);
      const [shown] = await present(deps, ctx, [row!]);
      return { session: shown! };
    },
  );

  route(
    r,
    {
      method: 'delete',
      path: '/api/students/:id/study/:sessionId',
      summary: 'Delete a timer or typed-in session (6.7); the estimates of its day are made again',
      tags: ['study'],
      access: 'member',
      params: sessionParams,
      response: z.object({ removed: z.boolean() }),
      errors: { 404: 'No such child or session', 409: 'An estimate or an open session cannot be deleted' },
    },
    async (req, { params }) => {
      const ctx = await child(req, params.id);
      const s = await recordedOf(ctx, params.sessionId);
      await deps.db.delete(studySessions).where(eq(studySessions.id, s.id));
      await recomputeInferred(deps.db, ctx.student.id, ctx.timezone, [dayOf(s.startedAt, ctx.timezone)]);
      return { removed: true };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/study',
      summary:
        'Study time of a period (screen.study, 5.8): totals with "was", per school day, by subject, per bucket of the trend, and by day with the batches; time only',
      tags: ['study'],
      access: 'member',
      params: childParams,
      query: periodQuery.extend({
        /** "Timer only" (study.onlyTimer): estimates left out */
        onlyTimer: z.enum(['true', 'false']).default('false'),
        /** One subject (the subject screen's card) */
        subject: id.optional(),
      }),
      response: z.object({
        period: periodOut,
        totalSec: z.number(),
        /** The instance before; null when there is none */
        prevTotalSec: z.number().nullable(),
        /** School days of the period up to today: "Per school day" (study.perDay) divides by them */
        schoolDays: z.number(),
        prevSchoolDays: z.number().nullable(),
        bySubject: z.array(z.object({ subject: subjectRef.nullable(), sec: z.number(), estimated: z.boolean() })),
        /** The trend's buckets (same as /trend): one bar of time each */
        buckets: z.array(
          z.object({ from: z.string(), to: z.string(), future: z.boolean(), selected: z.boolean(), sec: z.number() }),
        ),
        days: z.array(
          z.object({
            date: z.string(),
            sec: z.number(),
            items: z.array(z.discriminatedUnion('type', [sessionOut.extend({ type: z.literal('session') }), batchOut])),
          }),
        ),
      }),
      errors: { 404: 'No such child, period or subject' },
    },
    async (req, { params, query }) => {
      const ctx = await child(req, params.id);
      if (query.subject) await subjectOf(deps, ctx, query.subject);
      const p = resolvePeriod(ctx, query);
      const onlyTimer = query.onlyTimer === 'true';
      const keep = (s: SessionRow) =>
        (!onlyTimer || s.source !== 'inferred') && (!query.subject || s.subjectId === query.subject);
      const tz = ctx.timezone;
      const prev = p.instance ? previousInstance(ctx.period, p.instance) : null;
      const buckets = p.instance ? trendBuckets(ctx.period, p.instance) : [];
      // one read covers the period, the one before and the buckets of the trend
      const from = [p.from, prev?.from, buckets[0]?.from].filter((x): x is ISODate => !!x).sort()[0]!;
      const all = (await sessionsIn(deps.db, ctx.student.id, tz, from, p.to)).filter(keep);
      const within = (a: ISODate, b: ISODate) =>
        all.filter((s) => dayOf(s.startedAt, tz) >= a && dayOf(s.startedAt, tz) <= b);
      const sum = (list: readonly SessionRow[]) => list.reduce((n, s) => n + s.activeSec, 0);
      const inP = within(p.from, p.to);
      const cal = { weekend: ctx.manifest.calendar.weekend, holidays: ctx.holidayRows };

      const bySubject = new Map<string | null, { sec: number; estimated: boolean }>();
      for (const s of inP) {
        const k = s.subjectId;
        const v = bySubject.get(k) ?? { sec: 0, estimated: false };
        v.sec += s.activeSec;
        v.estimated ||= s.source === 'inferred';
        bySubject.set(k, v);
      }
      const shown = await present(deps, ctx, inP);
      const refs = new Map(shown.map((s) => [s.subject?.id ?? null, s.subject]));

      // batches of ticks: a fact without time (only on the whole-family view, not for one subject)
      const ticks = query.subject ? [] : await ticksIn(deps.db, ctx.student.id, tz, p.from, p.to);
      const { batches } = inferStudy(ticks, [], tz);
      const days = new Map<ISODate, { sec: number; items: unknown[] }>();
      const dayEntry = (d: ISODate) => {
        const e = days.get(d) ?? { sec: 0, items: [] };
        days.set(d, e);
        return e;
      };
      for (const s of shown) {
        const e = dayEntry(dayOf(s.startedAt, tz));
        e.sec += s.activeSec;
        e.items.push({ type: 'session', ...s });
      }
      for (const b of batches) {
        dayEntry(b.date).items.push({
          type: 'batch',
          at: b.firstAt,
          count: b.count,
          spanSec: Math.round((b.lastAt.getTime() - b.firstAt.getTime()) / 1000),
        });
      }
      const timeOf = (x: unknown) => {
        const o = x as { startedAt?: Date; at?: Date };
        return (o.startedAt ?? o.at)!.getTime();
      };

      return {
        period: periodOf(p),
        totalSec: sum(inP),
        prevTotalSec: prev ? sum(within(prev.from, prev.to)) : null,
        schoolDays: studySchoolDays(cal, p.from, p.to, ctx.today),
        prevSchoolDays: prev ? studySchoolDays(cal, prev.from, prev.to, ctx.today) : null,
        bySubject: [...bySubject]
          .map(([k, v]) => ({ subject: refs.get(k) ?? null, ...v }))
          .sort((a, b) => b.sec - a.sec),
        buckets: buckets.map((b) => ({
          from: b.from,
          to: b.to,
          future: b.future,
          selected: b.selected,
          sec: sum(within(b.from, b.to)),
        })),
        days: [...days]
          .sort(([a], [b]) => (a < b ? 1 : -1))
          .map(([date, e]) => ({
            date,
            sec: e.sec,
            items: (e.items as { startedAt?: Date; at?: Date }[]).sort((a, b) => timeOf(a) - timeOf(b)),
          })) as never,
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/study/options',
      summary:
        'The start sheet (study.startSheet, 6.7): the lessons of the next two weeks that have not passed, "Soon" (study.soon): up to four worth starting now, and every subject of the year with its next lesson, in that order',
      tags: ['study'],
      access: 'member',
      params: childParams,
      response: z.object({
        lessons: z.array(lessonOut),
        soon: z.array(z.string()),
        subjects: z.array(z.object({ subject: subjectRef, next: z.string().nullable() })),
      }),
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => {
      const ctx = await child(req, params.id);
      const ahead = (await lessonsIn(deps.db, ctx, { from: ctx.today, to: addDays(ctx.today, 14) })).filter(
        (l) => !l.cancelled && !lessonPassed({ date: l.date, end: l.end }, ctx.now, ctx.timezone),
      );
      // "next lesson: Tue, 20 Oct" (study.nextLesson): the first lesson still ahead, past the two weeks when needed
      const nextOf = new Map<string, string>();
      for (const l of ahead) if (!nextOf.has(l.subjectId)) nextOf.set(l.subjectId, l.date);
      const later = await deps.db
        .select({ subjectId: lessons.subjectId, date: min(lessons.date) })
        .from(lessons)
        .where(
          and(
            eq(lessons.studentId, ctx.student.id),
            gt(lessons.date, addDays(ctx.today, 14)),
            isNull(lessons.removedAt),
          ),
        )
        .groupBy(lessons.subjectId);
      for (const l of later) if (l.subjectId && l.date && !nextOf.has(l.subjectId)) nextOf.set(l.subjectId, l.date);
      const subjectRows = (await subjectsOf(deps.db, ctx))
        .map((s) => ({ subject: refOf(ctx, s.id, s.name), next: nextOf.get(s.id) ?? null }))
        .sort(
          (a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999') || a.subject.name.localeCompare(b.subject.name),
        );
      // "Soon": the next school day's lessons not yet ready, then lessons further ahead whose tag is already inside
      // its prep days (a test on Tuesday), at most four
      const next = ahead.map((l) => l.date).find((d) => d > ctx.today);
      const soon = ahead.filter((l) => l.date === next && !l.ready).map((l) => l.id);
      for (const t of await tagsAhead(deps.db, ctx)) {
        if (soon.length >= 4) break;
        if (t.daysLeft > (t.prepDays ?? 1) || soon.includes(t.lessonId)) continue;
        const l = ahead.find((x) => x.id === t.lessonId);
        if (l && !l.ready) soon.push(l.id);
      }
      return { lessons: ahead, soon: soon.slice(0, 4), subjects: subjectRows };
    },
  );

  return r;
}
