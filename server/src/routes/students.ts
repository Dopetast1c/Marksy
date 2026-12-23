import {
  addDays,
  availableKinds,
  compareSubjects,
  comparePeriods,
  holidayKind,
  listInstances,
  markBand,
  marksSummary,
  movers,
  periodInstance,
  periodStats,
  previousInstance,
  termKind,
} from '@marksy/core';
import type { PeriodKind } from '@marksy/core';
import { and, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { bellSchedules, userSeen } from '../db/schema';
import { childName } from '../family/children';
import type { AppDeps } from '../http/context';
import { memberOf } from '../http/context';
import { route } from '../http/route';
import { loadChild, periodQuery, resolvePeriod } from '../students/context';
import type { ChildContext } from '../students/context';
import {
  absencesIn,
  chipOf,
  factOf,
  lessonCounts,
  lessonsIn,
  marksIn,
  refOf,
  refOrNull,
  subjectsOf,
} from '../students/data';
import { childEvents, tagsAhead } from '../students/events';
import { finalsOf, finalsState } from '../students/finals';
import { nearGoalOut, nearGoals } from '../students/goals';
import { feedItem, feedItems, lastSeen } from '../students/feed';
import { markPassOf } from '../students/tags';
import { homeOf, homeOut } from '../students/home';
import { nowLine } from '../students/now';
import { trendOf, trendResponse } from '../students/trend';
import { localTime } from '../sync/time';
import { visibleStudents } from './me';
import {
  bandCount,
  bandRole,
  bandsOf,
  childEvent,
  comparison,
  distributionOf,
  distributionOut,
  finalsStateOut,
  lessonOut,
  markChip,
  marksSummaryOut,
  nowLine as nowLineSchema,
  instanceOut,
  periodOf,
  periodOut,
  subjectRef,
} from './read-schemas';

// The read API of one child (docs/design.md 5.2 to 5.4, 5.9, 9): the picker cards, Home (screen.home), the marks feed,
// Subjects (screen.subjects), the subject screen with its trend and regular week, absences, Attention (screen.events),
// School (more.school). Everything is on the child's scale and calendar;
// the teacher's comments without a mark (D56) come only where the provider has behaviour, never as marks.

const id = z.string().uuid();
const childParams = z.object({ id });

export function studentRoutes(deps: AppDeps): Router {
  const r = Router();
  const child = loadChild.bind(null, deps);
  const nearestTagOf = async (ctx: ChildContext) => {
    const [t] = await tagsAhead(deps.db, ctx);
    return t
      ? {
          tag: t.tag,
          lessonId: t.lessonId,
          date: t.date,
          daysLeft: t.daysLeft,
          slot: t.slot,
          subjectName: t.subjectName,
        }
      : null;
  };

  route(
    r,
    {
      method: 'get',
      path: '/api/students',
      summary: '"Who first?" (pick.title): every child the person sees, with what the card shows, in one request',
      tags: ['students'],
      access: 'member',
      response: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          classLabel: z.string().nullable(),
          grade: z.number().nullable(),
          schoolLabel: z.string().nullable(),
          /** The children's schools differ: the card names the school (design.md 4) */
          showSchool: z.boolean(),
          hasMarks: z.boolean(),
          newCount: z.number(),
          week: comparison.nullable(),
          absencesWeek: z.number().nullable(),
          /**
           * A year without marks: the lessons and homework of the next school day instead (the next day with lessons
           * within two weeks, so a Saturday shows Monday); null with marks or without lessons ahead
           */
          nextDay: z.object({ date: z.string(), lessons: z.number(), homework: z.number() }).nullable(),
          now: nowLineSchema.nullable(),
          /** A critical row in this week's Attention (screen.events): the red badge on the child's avatar in the StudentBar (design 4) */
          alert: z.boolean(),
          /** The nearest lesson still ahead that carries a family tag, within two weeks (6.3); null without one */
          nearestTag: z
            .object({
              tag: z.object({
                id: z.string(),
                name: z.string(),
                icon: z.string().nullable(),
                tone: z.enum(['normal', 'important']),
                presetKey: z.string().nullable(),
              }),
              lessonId: z.string(),
              date: z.string(),
              daysLeft: z.number(),
              slot: z.number().nullable(),
              subjectName: z.string(),
            })
            .nullable(),
        }),
      ),
    },
    async (req) => {
      const m = memberOf(req);
      const kids = await visibleStudents(deps.db, m.userId, m.familyId);
      const schools = new Set(kids.map((k) => `${k.student.providerId}|${k.student.schoolId ?? ''}`));
      const showSchool = schools.size > 1 && kids.every((k) => k.student.schoolId);
      const cards = [];
      for (const { student } of kids) {
        const ctx = await child(req, student.id);
        const week = periodInstance(ctx.period, 'week', 0);
        let weekCmp = null;
        if (ctx.scale && week) {
          const all = (await marksIn(deps.db, student.id)).map(factOf);
          const prev = previousInstance(ctx.period, week);
          weekCmp = comparePeriods(
            ctx.scale,
            periodStats(ctx.scale, all, week),
            prev && periodStats(ctx.scale, all, prev),
          );
        }
        const seen = await lastSeen(deps, ctx);
        const newCount = (await marksIn(deps.db, student.id)).filter((x) => !seen || x.firstSeenAt > seen).length;
        const today = await lessonsIn(deps.db, ctx, { from: ctx.today, to: ctx.today });
        const ahead = ctx.scale
          ? []
          : (await lessonsIn(deps.db, ctx, { from: addDays(ctx.today, 1), to: addDays(ctx.today, 14) })).filter(
              (l) => !l.cancelled,
            );
        const nextDate = ahead.map((l) => l.date).sort()[0];
        const next = nextDate ? ahead.filter((l) => l.date === nextDate) : [];
        cards.push({
          id: student.id,
          name: childName(student),
          classLabel: student.classLabel,
          grade: student.grade,
          schoolLabel: student.schoolLabel ?? ctx.manifest.name,
          showSchool,
          hasMarks: !!ctx.scale,
          newCount,
          week: weekCmp,
          absencesWeek: week && ctx.caps.attendance !== 'none' ? (await absencesIn(deps.db, ctx, week)).length : null,
          nextDay: nextDate
            ? {
                date: nextDate,
                lessons: next.length,
                homework: next.filter((l) => l.homework || l.ownHomework.length).length,
              }
            : null,
          now: nowLine(today, localTime(ctx.now, ctx.timezone).minutes),
          // a tag never raises the badge: tags never notify (6.3), and a test tomorrow is not an alarm
          alert: (
            await childEvents(deps.db, ctx, resolvePeriod(ctx, { period: 'week', offset: 0 }), { noSent: true })
          ).some((e) => e.severity === 'critical' && e.kind !== 'tag'),
          nearestTag: await nearestTagOf(ctx),
        });
      }
      return cards;
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/periods',
      summary:
        'The period kinds the child has, every instance of each, and the pictures of the period sheet (design.md 5.0)',
      tags: ['students'],
      access: 'member',
      params: childParams,
      response: z.object({
        today: z.string(),
        /**
         * The first day of the week for this person, 0 = Sunday (users.settings.weekStart, else the school's, D66):
         * every week instance starts there, and so do the rows of the sheet's calendar
         */
        weekStart: z.number(),
        /** The school's weekend, 0 = Sunday (manifest.calendar), whatever the person's week start */
        weekend: z.array(z.number()),
        /** The current school year: the month tiles and the term strip span it */
        schoolYear: z.object({ from: z.string(), to: z.string() }),
        kinds: z.array(z.enum(['week', 'month', 'term', 'year'])),
        /**
         * Each instance with its count (D2): its marks, or its lessons in a year without marks; and its average over
         * every mark (null without marks or without a scale): the month tiles and the term rows of the sheet
         */
        instances: z.record(
          z.string(),
          z.array(periodOut.extend({ count: z.number(), average: z.number().nullable() })),
        ),
        /** What the counts are */
        counts: z.enum(['marks', 'lessons']),
        /** The finals entry row on Marks and Subjects (design.md 5.3); null without terms or finals */
        finals: finalsStateOut.nullable(),
        /**
         * Every term of the current school year, the ones ahead too (offset below 0: "ahead", period.ahead), for the
         * strip and the rows of the sheet's term picture; empty without terms
         */
        terms: z.array(
          z.object({
            offset: z.number(),
            from: z.string(),
            to: z.string(),
            termLabel: z.string().nullable(),
            termShort: z.string().nullable(),
            termKind: termKind,
            termIndex: z.number(),
            count: z.number(),
            average: z.number().nullable(),
          }),
        ),
        /**
         * The last term of the school year before, when Marksy has it: what the first term compares with ("was: in
         * Quarter IV last year", design.md 5.3, D69); null otherwise and without terms
         */
        lastYearTerm: z.object({ termKind, termIndex: z.number() }).nullable(),
        /** The school's holidays inside the school year: tinted in the sheet's calendar and the term strip */
        holidays: z.array(z.object({ from: z.string(), to: z.string() })),
        /**
         * The days of the school year with marks, each with the bands of its first three marks (a dot per mark in the
         * week calendar); empty in a year without marks
         */
        days: z.array(
          z.object({ date: z.string(), bands: z.array(z.enum(['critical', 'low', 'good', 'top']).nullable()) }),
        ),
      }),
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => {
      const ctx = await child(req, params.id);
      const kinds = availableKinds(ctx.period);
      const use = ctx.scale ? ('marks' as const) : ('lessons' as const);
      // one read of the year, counted per instance
      const marks = ctx.scale ? (await marksIn(deps.db, ctx.student.id)).filter((m) => m.values.length) : [];
      const dates = ctx.scale
        ? marks.map((m) => m.date)
        : (await lessonsIn(deps.db, ctx, { from: ctx.period.schoolYear.from, to: ctx.period.schoolYear.to }))
            .filter((l) => !l.cancelled)
            .map((l) => l.date);
      const facts = marks.map(factOf);
      const countIn = (from: string, to: string) => dates.filter((d) => d >= from && d <= to).length;
      const averageIn = (from: string, to: string) =>
        ctx.scale ? periodStats(ctx.scale, facts, { from, to }).average : null;
      const year = ctx.period.schoolYear;
      // the week grid's dots: this school year only (the earlier years count for Year, never for a dot)
      const byDay = new Map<string, (typeof marks)[number][]>();
      for (const m of marks)
        if (m.date >= year.from && m.date <= year.to) byDay.set(m.date, [...(byDay.get(m.date) ?? []), m]);
      const current = listInstances(ctx.period, 'term', use)[0];
      const currentIndex = current ? ctx.period.terms.indexOf(current.term!) : -1;
      return {
        today: ctx.today,
        weekStart: ctx.period.weekStart,
        weekend: ctx.manifest.calendar.weekend,
        schoolYear: year,
        kinds,
        counts: use,
        finals: ctx.scale ? finalsState(ctx, await finalsOf(deps.db, ctx)) : null,
        instances: Object.fromEntries(
          kinds.map((k: PeriodKind) => [
            k,
            listInstances(ctx.period, k, use).map((i) => ({
              ...instanceOut(i),
              count: countIn(i.from, i.to),
              average: averageIn(i.from, i.to),
            })),
          ]),
        ),
        terms: ctx.period.terms.map((t, i) => ({
          offset: currentIndex - i,
          from: t.start,
          to: t.end,
          termLabel: t.label ?? null,
          termShort: t.shortLabel ?? null,
          termKind: t.kind,
          termIndex: t.index,
          count: t.start <= ctx.today ? countIn(t.start, t.end) : 0,
          average: t.start <= ctx.today ? averageIn(t.start, t.end) : null,
        })),
        lastYearTerm: ctx.period.lastYearTerm
          ? { termKind: ctx.period.lastYearTerm.kind, termIndex: ctx.period.lastYearTerm.index }
          : null,
        holidays: ctx.holidayRows
          .filter((h) => h.end >= year.from && h.start <= year.to)
          .map((h) => ({ from: h.start, to: h.end })),
        days: [...byDay].map(([date, ms]) => ({
          date,
          bands: ms.slice(0, 3).map((m) => (ctx.scale ? markBand(ctx.scale, m.values) : null)),
        })),
      };
    },
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/students/:id/seen',
      summary: 'Everything of the child is seen now ("new" counts from here)',
      tags: ['students'],
      access: 'member',
      params: childParams,
      status: 204,
      response: null,
    },
    async (req, { params }) => {
      const ctx = await child(req, params.id);
      await deps.db
        .insert(userSeen)
        .values({ userId: ctx.userId, studentId: ctx.student.id, lastSeenAt: ctx.now })
        .onConflictDoUpdate({ target: [userSeen.userId, userSeen.studentId], set: { lastSeenAt: ctx.now } });
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/overview',
      summary:
        'Home (screen.home): the period on the child scale, last day, movers, Attention (screen.events), next day, the Now card (nowCard)',
      tags: ['students'],
      access: 'member',
      params: childParams,
      query: periodQuery,
      response: z.object({
        period: periodOut,
        hasMarks: z.boolean(),
        comparison: comparison.nullable(),
        marksCount: z.number(),
        /** The count of the instance before ("was N", stat.was, under Marks, stat.count); null when there is none */
        prevMarksCount: z.number().nullable(),
        bands: z.array(bandCount),
        /** One bucket per value of the scale (the Distribution card, stat.distribution); empty without a scale */
        distribution: distributionOut,
        absences: z.number().nullable(),
        prevAbsences: z.number().nullable(),
        newCount: z.number(),
        /**
         * A year without marks (D49): the two tiles count lessons and homework in the instance (lessons are planned
         * ahead, so the current week counts to its end) and in the one before; null with a scale
         */
        lessonTiles: z
          .object({
            lessons: z.number(),
            homework: z.number(),
            prevLessons: z.number().nullable(),
            prevHomework: z.number().nullable(),
          })
          .nullable(),
        /** The most recent school day with marks up to today (today on a school day, Friday at the weekend) */
        lastDay: z
          .object({
            date: z.string(),
            marks: z.array(
              z.object({
                subject: subjectRef,
                mark: markChip,
                workType: z.string().nullable(),
                comment: z.string().nullable(),
              }),
            ),
          })
          .nullable(),
        movers: z.array(z.object({ subject: subjectRef, comparison, count: z.number() })),
        attention: z.array(childEvent),
        attentionTotal: z.number(),
        /** The next school day after today with its lessons as Timetable (screen.schedule) has them (the compact LessonRow) */
        nextDay: z.object({ date: z.string(), lessons: z.array(lessonOut) }).nullable(),
        now: nowLineSchema.nullable(),
        /** "Close to the goal" (home.nearGoal.mixed, 5.7): subjects one step from their goal, for a student's Home; null with guidance off */
        nearGoals: z.array(nearGoalOut).nullable(),
      }),
      errors: { 404: 'No such child or period' },
    },
    async (req, { params, query }) => {
      const ctx = await child(req, params.id);
      const p = resolvePeriod(ctx, query);
      const range = { from: p.from, to: p.to };
      const all = await marksIn(deps.db, ctx.student.id);
      const inP = all.filter((x) => x.date >= p.from && x.date <= p.to);
      const prev = p.instance ? previousInstance(ctx.period, p.instance) : null;
      const scale = ctx.scale;
      const facts = all.map(factOf);
      const stats = scale ? periodStats(scale, facts, range) : null;
      const subjectRows = await subjectsOf(deps.db, ctx);
      const moved = scale
        ? movers(
            compareSubjects(
              scale,
              facts,
              subjectRows.map((s) => s.id),
              range,
              prev && { from: prev.from, to: prev.to },
            ),
          )
        : [];
      const seen = await lastSeen(deps, ctx);
      // the last school day with marks, whatever the period: today, or Friday at the weekend (design.md 5.2)
      const upToToday = all.filter((x) => x.date <= ctx.today);
      const lastDate = upToToday
        .map((x) => x.date)
        .sort()
        .at(-1);
      const events = await childEvents(deps.db, ctx, p);
      const ahead = await lessonsIn(deps.db, ctx, { from: addDays(ctx.today, 1), to: addDays(ctx.today, 14) });
      const nextDate = ahead.map((l) => l.date).sort()[0];
      const nextLessons = ahead.filter((l) => l.date === nextDate);
      const today = await lessonsIn(deps.db, ctx, { from: ctx.today, to: ctx.today });
      const tiles = scale ? null : await lessonCounts(deps.db, ctx, resolvePeriod(ctx, query, 'lessons'));
      return {
        period: periodOf(p),
        hasMarks: !!scale,
        comparison: scale && stats ? comparePeriods(scale, stats, prev && periodStats(scale, facts, prev)) : null,
        marksCount: stats?.count ?? 0,
        prevMarksCount: scale && prev ? periodStats(scale, facts, prev).count : null,
        bands: scale && stats ? bandsOf(scale, stats, prev && periodStats(scale, facts, prev)) : [],
        distribution: scale
          ? distributionOf(
              scale,
              inP.flatMap((x) => x.values),
            )
          : [],
        absences: ctx.caps.attendance === 'none' ? null : (await absencesIn(deps.db, ctx, range)).length,
        prevAbsences:
          ctx.caps.attendance === 'none' || !prev
            ? null
            : (await absencesIn(deps.db, ctx, { from: prev.from, to: prev.to })).length,
        newCount: all.filter((x) => !seen || x.firstSeenAt > seen).length,
        lessonTiles: tiles,
        lastDay: lastDate
          ? {
              date: lastDate,
              marks: upToToday
                .filter((x) => x.date === lastDate)
                .map((x) => ({
                  subject: refOf(ctx, x.subjectId, x.subjectName),
                  mark: chipOf(scale, x),
                  workType: x.workType,
                  comment: x.comment,
                })),
            }
          : null,
        movers: moved.map((mv) => {
          const s = subjectRows.find((x) => x.id === mv.subjectId)!;
          const { subjectId: _s, count, ...cmp } = mv;
          return { subject: refOf(ctx, s.id, s.name), comparison: cmp, count };
        }),
        attention: events.slice(0, 5),
        attentionTotal: events.length,
        nextDay: nextDate ? { date: nextDate, lessons: nextLessons } : null,
        now: nowLine(
          today,
          localTime(ctx.now, ctx.timezone).minutes,
          nextDate ? { date: nextDate, lessons: nextLessons } : null,
        ),
        nearGoals: await nearGoals(deps, ctx),
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/home',
      summary:
        'Home (screen.home, design.md 5.2, D68): the term against the previous one, the last month, the finals and their edge, what changed this month, Attention over its own week; no period',
      tags: ['students'],
      access: 'member',
      params: childParams,
      response: homeOut,
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => homeOf(deps, await child(req, params.id)),
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/marks',
      summary: 'Marks (screen.marks): marks and teacher comments by day, newest first (cursor pages)',
      tags: ['students'],
      access: 'member',
      params: childParams,
      query: periodQuery.extend({
        subject: id.optional(),
        /** all: marks and comments; only: the teacher's comments without a mark (D56); none: marks only */
        comments: z.enum(['all', 'only', 'none']).default('all'),
        tags: z.string().optional(),
        tagMode: z.enum(['any', 'all']).default('any'),
        /** The level picked on the summary card (design.md 5.3a): only the marks at that level of the scale */
        level: bandRole.optional(),
        cursor: z.coerce.number().int().min(0).default(0),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
      response: z.object({ period: periodOut, items: z.array(feedItem), next: z.number().nullable() }),
      errors: { 404: 'No such child or period' },
    },
    async (req, { params, query }) => {
      const ctx = await child(req, params.id);
      const p = resolvePeriod(ctx, query);
      const all = await feedItems(deps, ctx, p, {
        subjectId: query.subject,
        comments: query.comments,
        tags: query.tags?.split(',').filter(Boolean),
        tagMode: query.tagMode,
        level: query.level,
        feed: true,
      });
      const page = all.slice(query.cursor, query.cursor + query.limit);
      const next = query.cursor + query.limit < all.length ? query.cursor + query.limit : null;
      return { period: periodOf(p), items: page, next };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/marks/summary',
      summary:
        "Marks' summary card (design.md 5.3a): the period against the previous one of its kind, by average and level",
      tags: ['students'],
      access: 'member',
      params: childParams,
      query: periodQuery.extend({
        comments: z.enum(['all', 'only', 'none']).default('all'),
        tags: z.string().optional(),
        tagMode: z.enum(['any', 'all']).default('any'),
      }),
      response: z.object({ period: periodOut, summary: marksSummaryOut.nullable() }),
      errors: { 404: 'No such child or period' },
    },
    async (req, { params, query }) => {
      const ctx = await child(req, params.id);
      const p = resolvePeriod(ctx, query);
      // no card for a child without marks or with "Only the teacher's comments" (filter.commentsOnly) on
      if (!ctx.scale || query.comments === 'only' || !p.instance) return { period: periodOf(p), summary: null };
      const pass = await markPassOf(deps.db, ctx, {
        comments: query.comments,
        tags: query.tags?.split(',').filter(Boolean),
        tagMode: query.tagMode,
      });
      const facts = (await marksIn(deps.db, ctx.student.id)).filter(pass).map(factOf);
      const prev = previousInstance(ctx.period, p.instance);
      const s = marksSummary(ctx.scale, facts, { from: p.from, to: p.to }, prev && { from: prev.from, to: prev.to });
      return {
        period: periodOf(p),
        summary: {
          ...s,
          prevPeriod: prev ? instanceOut({ ...prev, ...(prev.term && { term: prev.term }) }) : null,
          lastYear: !!prev && prev.kind === 'term' && prev.from < ctx.period.schoolYear.from,
        },
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/trend',
      summary: 'Trend (stat.trend) over all marks: the buckets of the selected period (TrendCard on Home)',
      tags: ['students'],
      access: 'member',
      params: childParams,
      query: periodQuery,
      response: trendResponse,
      errors: { 404: 'No such child or period' },
    },
    async (req, { params, query }) => trendOf(deps, await child(req, params.id), query),
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/absences',
      summary: 'Absences of a period (empty where the provider has no attendance)',
      tags: ['students'],
      access: 'member',
      params: childParams,
      query: periodQuery,
      response: z.object({
        period: periodOut,
        items: z.array(
          z.object({
            id: z.string(),
            date: z.string(),
            status: z.string(),
            excused: z.boolean().nullable(),
            code: z.string().nullable(),
            subject: subjectRef.nullable(),
            lessonId: z.string().nullable(),
          }),
        ),
      }),
      errors: { 404: 'No such child or period' },
    },
    async (req, { params, query }) => {
      const ctx = await child(req, params.id);
      const p = resolvePeriod(ctx, query);
      const rows = await absencesIn(deps.db, ctx, p);
      return {
        period: periodOf(p),
        items: rows.map((a) => ({
          id: a.id,
          date: a.date,
          status: a.status,
          excused: a.excused,
          code: a.code,
          subject: refOrNull(ctx, a.subjectId, a.subjectName),
          lessonId: a.lessonId,
        })),
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/events',
      summary: 'Attention (screen.events): ranked facts of the period; Home shows the first five of the same list',
      tags: ['students'],
      access: 'member',
      params: childParams,
      query: periodQuery.extend({
        skip: z.coerce.number().int().min(0).default(0),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      }),
      response: z.object({ period: periodOut, items: z.array(childEvent), total: z.number() }),
      errors: { 404: 'No such child or period' },
    },
    async (req, { params, query }) => {
      const ctx = await child(req, params.id);
      const p = resolvePeriod(ctx, query);
      const all = await childEvents(deps.db, ctx, p);
      return { period: periodOf(p), items: all.slice(query.skip, query.skip + query.limit), total: all.length };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/school',
      summary: 'School (more.school): the child’s bells, terms and holidays of the current school year (design.md 5.9)',
      tags: ['students'],
      access: 'member',
      params: childParams,
      response: z.object({
        timezone: z.string(),
        year: z.object({ label: z.string(), from: z.string(), to: z.string() }).nullable(),
        terms: z.array(
          z.object({
            id: z.string(),
            kind: z.string(),
            index: z.number(),
            label: z.string(),
            from: z.string(),
            to: z.string(),
            note: z.string().nullable(),
          }),
        ),
        /** kind names them in the app ("Autumn holidays", holiday.name.autumn); null when the diary does not say */
        holidays: z.array(
          z.object({ from: z.string(), to: z.string(), note: z.string().nullable(), kind: holidayKind.nullable() }),
        ),
        bells: z.array(
          z.object({
            label: z.string().nullable(),
            days: z.array(z.number()),
            periods: z.array(z.object({ slot: z.number(), start: z.string(), end: z.string() })),
          }),
        ),
      }),
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => {
      const ctx = await child(req, params.id);
      const bells = ctx.year
        ? await deps.db
            .select()
            .from(bellSchedules)
            .where(and(eq(bellSchedules.studentId, ctx.student.id), inArray(bellSchedules.schoolYearId, [ctx.year.id])))
        : [];
      return {
        timezone: ctx.timezone,
        year: ctx.year ? { label: ctx.year.label, from: ctx.year.startDate, to: ctx.year.endDate } : null,
        terms: ctx.termRows.map((t) => ({
          id: t.id,
          kind: t.kind,
          index: t.index,
          label: t.label,
          from: t.startDate,
          to: t.endDate,
          note: t.note,
        })),
        holidays: ctx.holidayRows.map((h) => ({ from: h.start, to: h.end, note: h.note, kind: h.kind })),
        bells: bells.map((b) => ({ label: b.label, days: b.days, periods: b.periods })),
      };
    },
  );

  return r;
}
