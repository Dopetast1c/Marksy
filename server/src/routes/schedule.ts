import { addDays, lessonPassed, termKind, trendOf, weekdayOf, weekStartOf } from '@marksy/core';
import { and, asc, eq, gt, gte, isNull, lte, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { finalMarks, lessonOverrides, lessons, schoolYears } from '../db/schema';
import type { AppDeps } from '../http/context';
import { route } from '../http/route';
import { registry } from '../openapi';
import { loadChild } from '../students/context';
import { factOf, lessonsIn, marksIn, refOf, subjectsOf } from '../students/data';
import { finalsOf, finalsState, lastYearFinals, termCell, termRef, yearCell } from '../students/finals';
import { lessonNotes } from '../students/lesson-notes';
import { manualFinalsIn, putManualFinals } from '../students/manual-finals';
import { tagHitsIn } from '../students/tags';
import {
  finalCellOut,
  finalsStateOut,
  hintOut,
  lessonOut,
  markChip,
  subjectRef,
  tagRefOut,
  termRefOut,
} from './read-schemas';

// Timetable (screen.schedule) and Finals (finals.screen) (docs/design.md 5.5, 5.3b, 9): lessons with homework, "Ready"
// (lesson.ready), "Lesson won't take place" (lessonMenu.cancel), the room, the child's subgroup and the teacher's comment without a mark (D56); term and year finals with the running average where
// a final is not posted yet.

const id = z.string().uuid();
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A school term as a lesson note names it: its kind and number, or the diary's own short name ("Q1"). Not a
 * registered component: a nullable registered one reaches the app's types as `& Record<string, never>`.
 */
const noteTermOut = z.object({ kind: termKind, index: z.number(), shortLabel: z.string().nullable() });

/** A lesson of Timetable (screen.schedule): the shared row plus the lesson notes of a lesson that has not passed (5.5); null once it has */
const scheduleLessonOut = lessonOut.extend({
  notes: z
    .object({
      /** the facts note, as of the lesson; null: no mark in the subject this school year yet */
      facts: z
        .object({
          /** what the average is over: the school's term that contains the lesson; null: the school year (terms: none) */
          term: noteTermOut.nullable(),
          /**
           * the average of the subject's marks in that term up to the start of the lesson, the subject screen's term
           * average; null: no marks in the term yet ("No marks in this quarter yet", lesson.facts.noneTerm.*)
           */
          average: z.number().nullable(),
          /**
           * the last five marks this school year, oldest first, each with its term: the app shows the scope and order
           * the viewer chose (Appearance, users.settings.appearance) and groups an earlier term's marks under its name
           */
          last: z.array(markChip.extend({ term: noteTermOut.nullable() })),
          lastDate: z.string(),
          /** lessons of the subject since the last mark ("2 lessons ago", lesson.facts.ago); cancelled ones are skipped */
          since: z.number(),
        })
        .nullable(),
      /** the signal note (guidance on): call after the family's callAfter lessons, callLow with a low average, push otherwise */
      signal: z
        .object({ kind: z.enum(['call', 'callLow', 'push']), lessons: z.number(), average: z.number().nullable() })
        .nullable(),
      /** the hint note (6.2, guidance on) */
      hint: z.union([hintOut, z.null()]),
    })
    .nullable(),
});

const attentionOut = z.object({
  tag: tagRefOut,
  field: z.enum(['topic', 'homework', 'type']),
  /** the diary's words that matched, as written */
  snippet: z.string().nullable(),
  /** a homework hit: the day it was set ("set Wed, 14 Oct: …", schedule.attentionHomework) */
  setOn: z.string().nullable(),
  lessonId: z.string(),
  date: z.string(),
  slot: z.number().nullable(),
  subject: subjectRef,
});

export function scheduleRoutes(deps: AppDeps): Router {
  const r = Router();

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/schedule',
      summary:
        'Timetable (screen.schedule): today, tomorrow, the next school day, or a week (week=0 this week, 1 next, -1 last)',
      tags: ['students'],
      access: 'member',
      params: z.object({ id }),
      query: z.object({
        /** today, tomorrow, next (the next day with lessons) or a date */
        day: z.union([z.enum(['today', 'tomorrow', 'next']), z.iso.date()]).optional(),
        week: z.coerce.number().int().min(-60).max(8).optional(),
      }),
      response: registry.register(
        'Schedule',
        z.object({
          from: z.string(),
          to: z.string(),
          days: z.array(z.object({ date: z.string(), lessons: z.array(scheduleLessonOut) })),
          /** "Worth a look" (subject.attention, 5.5): the range's lessons still ahead that carry a tag, by date and lesson number */
          attention: z.array(attentionOut),
        }),
      ),
      errors: { 404: 'No such child' },
    },
    async (req, { params, query }) => {
      const ctx = await loadChild(deps, req, params.id);
      let from = ctx.today;
      let to = ctx.today;
      if (query.week !== undefined) {
        // the person's own week (D66); the school's days inside it stay the school's (schoolDays below)
        from = addDays(weekStartOf(ctx.today, ctx.period.weekStart), 7 * query.week);
        to = addDays(from, 6);
      } else if (query.day && ISO_DAY.test(query.day)) {
        from = to = query.day;
      } else if (query.day === 'tomorrow') {
        from = to = addDays(ctx.today, 1);
      } else if (query.day === 'next') {
        // the next day after today that has lessons
        const [next] = await deps.db
          .select({ date: lessons.date })
          .from(lessons)
          .where(and(eq(lessons.studentId, ctx.student.id), gt(lessons.date, ctx.today), isNull(lessons.removedAt)))
          .orderBy(asc(lessons.date))
          .limit(1);
        from = to = next?.date ?? addDays(ctx.today, 1);
      }
      const rows = await lessonsIn(deps.db, ctx, { from, to });
      const notes = await lessonNotes(
        deps.db,
        ctx,
        { from, to },
        rows,
        (id) => !!rows.find((l) => l.id === id)?.isTest,
      );
      // every school day of the range (manifest.calendar, never a fixed week), and any other day that has lessons, so
      // a holiday or an empty school day is a day of its own (5.5); a single day is always itself
      const withLessons = new Set(rows.map((l) => l.date));
      const dates: string[] = [];
      for (let d = from; d <= to; d = addDays(d, 1))
        if (from === to || withLessons.has(d) || ctx.manifest.calendar.schoolDays.includes(weekdayOf(d))) dates.push(d);
      const ahead = rows.filter((l) => !l.cancelled && !lessonPassed(l, ctx.now, ctx.timezone));
      return {
        from,
        to,
        days: dates.map((date) => ({
          date,
          lessons: rows.filter((l) => l.date === date).map((l) => ({ ...l, notes: notes.get(l.id) ?? null })),
        })),
        attention: ahead.flatMap((l) =>
          l.tags.map((t) => ({
            ...t,
            lessonId: l.id,
            date: l.date,
            slot: l.slot,
            subject: { id: l.subjectId, name: l.subjectName, color: l.subjectColor },
          })),
        ),
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/schedule/days',
      summary: 'The days of the school year with lessons and how many (the Timetable navigator and its picker, 5.5)',
      tags: ['students'],
      access: 'member',
      params: z.object({ id }),
      response: z.object({
        today: z.string(),
        /**
         * The first day of the week for this person, 0 = Sunday (users.settings.weekStart, else the school's, D66):
         * where a week of Week (period.week) and the rows of the period sheet's calendar start
         */
        weekStart: z.number(),
        /** the school days of the week, 0 = Sunday (manifest.calendar): a week is a holiday week when all of them are */
        schoolDays: z.array(z.number()),
        /** the school's weekend, 0 = Sunday (manifest.calendar): faded in the period sheet's calendar */
        weekend: z.array(z.number()),
        /**
         * Every day with lessons; `held` leaves out the cancelled ones (the picker's count). A day whose lessons are
         * all cancelled stays reachable, so "Bring the lesson back" (lessonMenu.restore) is too. `tags`: the dots under
         * the day in the period sheet's calendar, one per tag on a held lesson, at most three: `test` for the family's
         * test tag, `tag` for any other.
         */
        days: z.array(
          z.object({
            date: z.string(),
            lessons: z.number(),
            held: z.number(),
            tags: z.array(z.enum(['test', 'tag'])),
          }),
        ),
      }),
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => {
      const ctx = await loadChild(deps, req, params.id);
      const { schoolDays, weekend } = ctx.manifest.calendar;
      const weekStart = ctx.period.weekStart;
      if (!ctx.year) return { today: ctx.today, weekStart, schoolDays, weekend, days: [] };
      const rows = await deps.db
        .select({
          date: lessons.date,
          lessons: sql<number>`count(*)::int`,
          held: sql<number>`(count(*) filter (where not ${lessons.cancelled} and ${lessonOverrides.lessonId} is null))::int`,
        })
        .from(lessons)
        .leftJoin(lessonOverrides, and(eq(lessonOverrides.lessonId, lessons.id), eq(lessonOverrides.cancelled, true)))
        .where(
          and(
            eq(lessons.studentId, ctx.student.id),
            isNull(lessons.removedAt),
            gte(lessons.date, ctx.year.startDate),
            lte(lessons.date, ctx.year.endDate),
          ),
        )
        .groupBy(lessons.date)
        .orderBy(asc(lessons.date));
      // the tags of the year's held lessons, one dot per tag due at a lesson (the same hits the tag note shows,
      // tagHitsIn): only the lessons' ids and dates are read, not the whole timetable of the year
      const year = { from: ctx.year.startDate, to: ctx.year.endDate };
      const held = await deps.db
        .select({ id: lessons.id, date: lessons.date })
        .from(lessons)
        .leftJoin(lessonOverrides, and(eq(lessonOverrides.lessonId, lessons.id), eq(lessonOverrides.cancelled, true)))
        .where(
          and(
            eq(lessons.studentId, ctx.student.id),
            isNull(lessons.removedAt),
            eq(lessons.cancelled, false),
            isNull(lessonOverrides.lessonId),
            gte(lessons.date, year.from),
            lte(lessons.date, year.to),
          ),
        );
      const dateOf = new Map(held.map((l) => [l.id, l.date]));
      const dots = new Map<string, ('test' | 'tag')[]>();
      for (const h of await tagHitsIn(deps.db, ctx, year, [])) {
        const date = h.dueLessonId ? dateOf.get(h.dueLessonId) : undefined;
        if (!date) continue;
        dots.set(date, [...(dots.get(date) ?? []), h.tag.presetKey === 'test' ? 'test' : 'tag']);
      }
      return {
        today: ctx.today,
        weekStart,
        schoolDays,
        weekend,
        days: rows.map((r) => ({ ...r, tags: (dots.get(r.date) ?? []).slice(0, 3) })),
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/finals/quarters',
      summary:
        'Finals (finals.screen) by term: the posted final, or the running average until it is posted, and the year',
      tags: ['students'],
      access: 'member',
      params: z.object({ id }),
      response: registry.register(
        'TermFinals',
        z.object({
          /**
           * The header line ("Quarter I is on, finals after 31 Oct", finals.running / "Quarter I finals posted today",
           * finals.postedToday)
           */
          state: finalsStateOut.nullable(),
          terms: z.array(termRefOut),
          /** The current school year (the table heading "2026/27 · 7 G") */
          year: z.object({ id: z.string(), label: z.string() }).nullable(),
          /** The school year the "final 2025/26: 8" (finals.lastYear) line under a subject comes from */
          lastYear: z.object({ id: z.string(), label: z.string() }).nullable(),
          rows: z.array(
            z.object({
              subject: subjectRef,
              /** Last year's year final of the subject with the same name; null: "new subject" (finals.newSubject, when lastYear) */
              lastYear: z.object({ raw: z.string(), value: z.number().nullable() }).nullable(),
              terms: z.array(finalCellOut.extend({ termId: z.string() })),
              year: finalCellOut,
            }),
          ),
        }),
      ),
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => {
      const ctx = await loadChild(deps, req, params.id);
      if (!ctx.year) return { state: null, year: null, terms: [], lastYear: null, rows: [] };
      const year = ctx.year;
      const [subjectRows, finals, last] = await Promise.all([
        subjectsOf(deps.db, ctx),
        finalsOf(deps.db, ctx),
        lastYearFinals(deps.db, ctx),
      ]);
      const facts = (await marksIn(deps.db, ctx.student.id, { from: year.startDate, to: year.endDate })).map(factOf);
      return {
        state: finalsState(ctx, finals),
        terms: ctx.termRows.map(termRef),
        year: { id: year.id, label: year.label },
        lastYear: last?.year ?? null,
        rows: subjectRows.map((s) => {
          const prev = last?.byName.get(s.name);
          return {
            subject: refOf(ctx, s.id, s.name),
            lastYear: prev ? { raw: prev.raw, value: prev.value } : null,
            terms: ctx.termRows.map((t) => ({ termId: t.id, ...termCell(ctx, finals, facts, s.id, t) })),
            year: yearCell(ctx, finals, facts, s.id),
          };
        }),
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/finals/years',
      summary:
        'Finals (finals.screen) by year: each subject’s year final over the school years Marksy has, the running year in italics',
      tags: ['students'],
      access: 'member',
      params: z.object({ id }),
      response: z.object({
        /** source: manual for a year typed in from the report card (6.1) */
        years: z.array(
          z.object({
            id: z.string(),
            label: z.string(),
            current: z.boolean(),
            source: z.enum(['api', 'manual']),
            /** The calendar year it starts in: what PUT …/final-marks takes */
            startYear: z.number(),
          }),
        ),
        rows: z.array(
          z.object({
            subjectName: z.string(),
            /** The subject of the current year, for the tap; null: "not this year" (finals.notThisYear) */
            subjectId: z.string().nullable(),
            /** In the current year but not in the one before it: "new subject" (finals.newSubject) */
            isNew: z.boolean(),
            cells: z.array(finalCellOut.extend({ yearId: z.string() })),
            /** The current year against the one before (D5: the arrow, no signed delta) */
            trend: z.enum(['up', 'down', 'flat']).nullable(),
          }),
        ),
      }),
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => {
      const ctx = await loadChild(deps, req, params.id);
      const current = ctx.year;
      const years = (
        await deps.db
          .select()
          .from(schoolYears)
          .where(and(eq(schoolYears.studentId, ctx.student.id), lte(schoolYears.startDate, ctx.today)))
          .orderBy(asc(schoolYears.startDate))
      ).filter((y) => !current || y.startDate <= current.startDate);
      const [yearFinals, subjectRows, finals] = await Promise.all([
        deps.db
          .select()
          .from(finalMarks)
          .where(
            and(eq(finalMarks.studentId, ctx.student.id), isNull(finalMarks.periodId), eq(finalMarks.role, 'final')),
          ),
        subjectsOf(deps.db, ctx),
        finalsOf(deps.db, ctx),
      ]);
      const facts = current
        ? (await marksIn(deps.db, ctx.student.id, { from: current.startDate, to: current.endDate })).map(factOf)
        : [];
      const before = current && years.length > 1 ? years[years.length - 2]! : null;
      // subjects are matched across years by the name the diary gives them (6.1)
      const names = [...new Set([...subjectRows.map((s) => s.name), ...yearFinals.map((f) => f.subjectName)])].sort(
        (a, b) => a.localeCompare(b),
      );
      const none = {
        kind: 'none' as const,
        raw: null,
        value: null,
        postedOn: null,
        source: null,
        forecast: null,
        projected: false,
      };
      return {
        years: years.map((y) => ({
          id: y.id,
          label: y.label,
          current: y.id === current?.id,
          source: y.source,
          startYear: Number(y.startDate.slice(0, 4)),
        })),
        rows: names.map((name) => {
          const s = subjectRows.find((x) => x.name === name);
          const cells = years.map((y) => {
            if (y.id === current?.id) return { yearId: y.id, ...(s ? yearCell(ctx, finals, facts, s.id) : none) };
            const f = yearFinals.find((x) => x.schoolYearId === y.id && x.subjectName === name);
            return {
              yearId: y.id,
              ...(f
                ? {
                    kind: 'final' as const,
                    raw: f.raw,
                    value: f.mark,
                    postedOn: f.date,
                    source: f.source,
                    forecast: null,
                    projected: false,
                  }
                : none),
            };
          });
          const cur = cells.at(-1)?.value ?? null;
          const prev = before ? (cells.at(-2)?.value ?? null) : null;
          return {
            subjectName: name,
            subjectId: s?.id ?? null,
            isNew: !!s && !!before && !yearFinals.some((x) => x.schoolYearId === before.id && x.subjectName === name),
            cells,
            trend: s && ctx.scale ? trendOf(ctx.scale, cur, prev) : null,
          };
        }),
      };
    },
  );

  route(
    r,
    {
      method: 'put',
      path: '/api/students/:id/final-marks',
      summary: 'Year finals of a school year before Marksy, typed in from the report card (admin and parents)',
      tags: ['students'],
      access: { roles: ['admin', 'parent'] },
      params: z.object({ id }),
      body: manualFinalsIn,
      response: z.object({ yearId: z.string().nullable(), count: z.number() }),
      errors: {
        400: 'Not a past year, a value off the scale, a subject twice, or a child without marks',
        404: 'No such child',
        409: 'The diary has this school year',
      },
    },
    async (req, { params, body }) => {
      const ctx = await loadChild(deps, req, params.id);
      return putManualFinals(deps, ctx, ctx.userId, body);
    },
  );

  return r;
}
