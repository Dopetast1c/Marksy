import {
  addDays,
  bandOf,
  compareSubjects,
  daysBetween,
  isLowMark,
  lessonPassed,
  markBand,
  previousInstance,
} from '@marksy/core';
import type { ISODate } from '@marksy/core';
import { and, arrayOverlaps, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  diaryAccounts,
  lessons,
  lessonTagHits,
  lessonTags,
  markEvents,
  marks,
  notifications,
  studentSources,
  subjects,
} from '../db/schema';
import type { MarkDiff } from '../db/schema';
import type { ChildContext, ResolvedPeriod } from './context';
import { absencesIn, chipOf, factOf, marksIn, refOf, refOrNull, remarksIn, subjectsOf } from './data';
import { mergeHits, refOfShown, shownTags, tagFamilies } from './tags';

// Attention (screen.events; docs/design.md 5.2a): computed on read from what sync recorded, never stored. Facts only: what a row says
// is data (a mark, a subject, a date), the words come from the app's i18n. Rows about the past follow the selected
// instance; rows about the future (holidays ahead) appear only in the current one. Ranked by severity, then date.

export type EventSeverity = 'critical' | 'low' | 'neutral' | 'good';
const ORDER: readonly EventSeverity[] = ['critical', 'low', 'neutral', 'good'];

export interface ChildEvent {
  kind:
    | 'low_mark'
    | 'mark_changed'
    | 'mark_removed'
    | 'absence'
    | 'average_down'
    | 'average_up'
    | 'teacher_comment'
    | 'holidays_ahead'
    | 'account_action'
    | 'tag';
  severity: EventSeverity;
  date: ISODate;
  subject: { id: string; name: string; color: string | null } | null;
  /** The facts the row shows; the app words them */
  facts: Record<string, unknown>;
  /** Where a tap goes */
  link: {
    screen: 'subject' | 'schedule' | 'school' | 'sync';
    subjectId?: string;
    lessonId?: string | null;
    date?: ISODate;
  };
  /** A notification about this fact came to the reader (design.md 11, "came in"): when, and by which channels */
  sent?: { at: string; channels: string[] } | null;
}

/** The fact a row is about, as the notification engine names it (notify/engine.ts) */
type Fact = string;

/** A teacher's comment is a fact for 7 days (design.md 5.2a, D56) */
const COMMENT_DAYS = 7;
const HOLIDAYS_AHEAD_DAYS = 7;
/** The longest prep a tag may have (the editor's limit): how far ahead tag rows are looked for */
const MAX_PREP_DAYS = 14;

/**
 * The tag hits on the child's lessons still ahead in the next `days` days (today and MAX_PREP_DAYS after it by
 * default), nearest first (6.3), merged as shown (shownTags): Attention (screen.events) shows those inside their prep
 * days, the picker card the nearest one, "In the timetable now" (tags.now) and "Don't forget" (home.dontForget) all
 * of them. A lesson that ended today is not ahead any more.
 */
export async function tagsAhead(db: Db, ctx: ChildContext, days = MAX_PREP_DAYS + 1) {
  const shown = await shownTags(db, ctx);
  if (!shown.rows.length) return [];
  const rows = await db
    .select({ hit: lessonTagHits, lesson: lessons })
    .from(lessonTagHits)
    .innerJoin(lessonTags, eq(lessonTags.id, lessonTagHits.tagId))
    .innerJoin(lessons, eq(lessons.id, lessonTagHits.dueLessonId))
    .where(
      and(
        inArray(lessonTagHits.familyId, await tagFamilies(db, ctx)),
        eq(lessonTags.familyId, lessonTagHits.familyId),
        eq(lessonTagHits.studentId, ctx.student.id),
        isNull(lessonTagHits.removedAt),
        isNull(lessons.removedAt),
        gte(lessonTagHits.dueDate, ctx.today),
        lte(lessonTagHits.dueDate, addDays(ctx.today, days - 1)),
      ),
    );
  // the same tag of a student's two families is one row (shownTags)
  const ahead = mergeHits(
    shown,
    rows
      .filter(({ lesson }) => !lessonPassed({ date: lesson.date, end: lesson.endTime }, ctx.now, ctx.timezone))
      .map(({ hit, lesson }) => ({ ...hit, lesson })),
  );
  const sourceIds = ahead.map((h) => h.sourceLessonId).filter((x): x is string => !!x);
  const sources = new Map(
    sourceIds.length
      ? (
          await db.select({ id: lessons.id, date: lessons.date }).from(lessons).where(inArray(lessons.id, sourceIds))
        ).map((s) => [s.id, s.date] as const)
      : [],
  );
  return ahead
    .map((hit) => ({
      tag: refOfShown(hit.shown),
      prepDays: hit.shown.prepDays,
      lessonId: hit.lesson.id,
      date: hit.dueDate as ISODate,
      daysLeft: daysBetween(ctx.today, hit.dueDate as ISODate),
      slot: hit.lesson.slot,
      startTime: hit.lesson.startTime,
      subjectId: hit.lesson.subjectId,
      subjectName: hit.lesson.subjectName,
      field: hit.field,
      snippet: hit.snippet,
      sourceDate: (hit.sourceLessonId && sources.get(hit.sourceLessonId)) || null,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.slot ?? 0) - (b.slot ?? 0));
}

/** A subject whose average moved, as an average_down / average_up row says it */
export interface AverageMove {
  subjectId: string;
  trend: 'up' | 'down';
  average: number;
  prevAverage: number;
  delta: number;
  count: number;
}

export interface EventOptions {
  /**
   * Home (design.md 5.2, D68) has no period: its "average falling / rising" rows come from the month comparison it
   * shows ("What changed this month", home.month.*), not from the instance before
   */
  averages?: readonly AverageMove[];
  /** "Came in" is not looked up (the children's cards only need the severity) */
  noSent?: boolean;
}

export async function childEvents(
  db: Db,
  ctx: ChildContext,
  p: ResolvedPeriod,
  opts: EventOptions = {},
): Promise<ChildEvent[]> {
  const range = { from: p.from, to: p.to };
  const out: ChildEvent[] = [];
  const facts = new Map<ChildEvent, Fact>();
  const subj = (id: string | null, name: string | null) => refOrNull(ctx, id, name);

  if (ctx.scale && ctx.rules) {
    const scale = ctx.scale;
    const rules = ctx.rules;
    const inRange = await marksIn(db, ctx.student.id, range);
    for (const m of inRange) {
      const low = m.values.some((v) => isLowMark(scale, v, rules));
      if (!low) continue;
      const row: ChildEvent = {
        kind: 'low_mark',
        severity: markBand(scale, m.values) === 'critical' ? 'critical' : 'low',
        date: m.date,
        subject: subj(m.subjectId, m.subjectName),
        facts: { mark: chipOf(scale, m), workType: m.workType, topic: m.topic, comment: m.comment },
        link: { screen: 'subject', subjectId: m.subjectId },
      };
      out.push(row);
      facts.set(row, `mark:${m.id}`);
    }
    // an average that moved against the previous instance by the family's step, on enough marks (6.1, 6.4); on Home,
    // the subjects its month comparison found, which the family's step and count still have to let through
    if (p.instance || opts.averages) {
      const subjectRows = await subjectsOf(db, ctx);
      let moved: AverageMove[];
      if (opts.averages)
        moved = opts.averages.filter((r) => Math.abs(r.delta) >= rules.dropStep && r.count >= rules.dropMinMarks);
      else {
        const all = await marksIn(db, ctx.student.id);
        const before = previousInstance(ctx.period, p.instance!);
        const rows = compareSubjects(
          scale,
          all.map(factOf),
          subjectRows.map((s) => s.id),
          range,
          before ? { from: before.from, to: before.to } : null,
        );
        moved = rows
          .filter((r) => r.delta != null && (r.trend === 'up' || r.trend === 'down'))
          .filter((r) => Math.abs(r.delta!) >= rules.dropStep && r.count >= rules.dropMinMarks)
          .sort((a, b) => Math.abs(b.delta!) - Math.abs(a.delta!))
          .map((r) => ({
            subjectId: r.subjectId,
            trend: r.trend as 'up' | 'down',
            average: r.average!,
            prevAverage: r.prevAverage!,
            delta: r.delta!,
            count: r.count,
          }));
      }
      // at most three drops, the biggest first, and the one biggest rise, so the list is not only bad news (6.1)
      const shown = [
        ...moved.filter((r) => r.trend === 'down').slice(0, 3),
        ...moved.filter((r) => r.trend === 'up').slice(0, 1),
      ];
      for (const r of shown) {
        const s = subjectRows.find((x) => x.id === r.subjectId);
        if (!s) continue;
        out.push({
          kind: r.trend === 'down' ? 'average_down' : 'average_up',
          // a drop into the lowest band is critical, any other drop low
          severity: r.trend === 'down' ? (bandOf(scale, r.average) === 'critical' ? 'critical' : 'low') : 'good',
          date: p.to,
          subject: refOf(ctx, s.id, s.name),
          facts: { average: r.average, prevAverage: r.prevAverage, delta: r.delta, count: r.count },
          link: { screen: 'subject', subjectId: s.id },
        });
      }
    }
  }

  // a mark the teacher changed or removed (mark_events), by the day the change was seen
  const changes = await db
    .select({
      kind: markEvents.kind,
      diff: markEvents.diff,
      createdAt: markEvents.createdAt,
      markId: marks.id,
      date: marks.date,
      raw: marks.raw,
      values: marks.values,
      markKind: marks.kind,
      subjectId: marks.subjectId,
      subjectName: subjects.name,
    })
    .from(markEvents)
    .innerJoin(marks, eq(marks.id, markEvents.markId))
    .innerJoin(subjects, eq(subjects.id, marks.subjectId))
    .where(and(eq(markEvents.studentId, ctx.student.id), gte(marks.date, range.from), lte(marks.date, range.to)))
    .orderBy(desc(markEvents.createdAt));
  for (const c of changes) {
    if (c.kind !== 'changed' && c.kind !== 'removed') continue;
    const diff = (c.diff ?? {}) as MarkDiff;
    const row: ChildEvent = {
      kind: c.kind === 'changed' ? 'mark_changed' : 'mark_removed',
      severity: 'neutral',
      date: c.date,
      subject: refOf(ctx, c.subjectId, c.subjectName),
      facts: {
        mark: chipOf(ctx.scale, { id: c.markId, values: c.values, raw: c.raw, kind: c.markKind }),
        before: diff.raw?.[0] ?? null,
        seenAt: c.createdAt,
      },
      link: { screen: 'subject', subjectId: c.subjectId },
    };
    out.push(row);
    facts.set(row, `mark:${c.markId}`);
  }

  for (const a of await absencesIn(db, ctx, range)) {
    const row: ChildEvent = {
      kind: 'absence',
      severity: 'low',
      date: a.date,
      subject: subj(a.subjectId, a.subjectName),
      facts: { status: a.status, excused: a.excused, code: a.code },
      link: { screen: 'schedule', lessonId: a.lessonId, date: a.date },
    };
    out.push(row);
    facts.set(row, `absence:${a.id}`);
  }

  // the teacher's comment without a mark (D56): a neutral fact for 7 days, no advice, no severity of its own
  const recent = { from: addDays(ctx.today, -(COMMENT_DAYS - 1)), to: ctx.today };
  for (const r of await remarksIn(db, ctx, range)) {
    if (r.date < recent.from || r.date > recent.to) continue;
    const row: ChildEvent = {
      kind: 'teacher_comment',
      severity: 'neutral',
      date: r.date,
      subject: subj(r.subjectId, r.subjectName),
      facts: { text: r.text, slot: r.slot },
      link: { screen: 'schedule', lessonId: r.lessonId, date: r.date },
    };
    out.push(row);
    facts.set(row, `comment:${r.id}`);
  }

  // the diary account that reads the child needs a new password or a code: for the admin and parents of the family
  // that owns it (5.2a); the diary refused the login, nothing is read until someone acts
  if (ctx.role !== 'student' && (!p.instance || p.instance.offset === 0)) {
    const [source] = await db
      .select({ requiresAction: diaryAccounts.requiresAction, accountId: diaryAccounts.id })
      .from(studentSources)
      .innerJoin(diaryAccounts, eq(diaryAccounts.id, studentSources.diaryAccountId))
      .where(
        and(
          eq(studentSources.studentId, ctx.student.id),
          eq(studentSources.active, true),
          eq(diaryAccounts.familyId, ctx.familyId),
        ),
      );
    if (source?.requiresAction)
      out.push({
        kind: 'account_action',
        severity: 'critical',
        date: ctx.today,
        subject: null,
        facts: { action: source.requiresAction },
        link: { screen: 'sync' },
      });
  }

  // a lesson ahead that carries a family tag, from its prep days before (the day before without them; 6.3): a fact
  // about the future, only in the current instance; the urgency is the days left
  if (!p.instance || p.instance.offset === 0) {
    for (const t of await tagsAhead(db, ctx)) {
      if (t.daysLeft > (t.prepDays ?? 1)) continue;
      out.push({
        kind: 'tag',
        severity: t.daysLeft <= 1 ? 'critical' : t.daysLeft === 2 ? 'low' : 'neutral',
        date: t.date,
        subject: refOf(ctx, t.subjectId, t.subjectName),
        facts: {
          tag: t.tag,
          daysLeft: t.daysLeft,
          slot: t.slot,
          field: t.field,
          snippet: t.snippet,
          sourceDate: t.sourceDate,
        },
        link: { screen: 'schedule', lessonId: t.lessonId, date: t.date },
      });
    }
  }

  // holidays within 7 days: a fact about the future, only in the current instance (5.2a)
  if (!p.instance || p.instance.offset === 0) {
    const next = ctx.holidayRows.find((h) => h.start > ctx.today && h.start <= addDays(ctx.today, HOLIDAYS_AHEAD_DAYS));
    if (next)
      out.push({
        kind: 'holidays_ahead',
        severity: 'neutral',
        date: next.start,
        subject: null,
        facts: { start: next.start, end: next.end, note: next.note, kind: next.kind },
        link: { screen: 'school' },
      });
  }

  if (!opts.noSent) await markSent(db, ctx, facts);
  return out.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || b.date.localeCompare(a.date));
}

/**
 * "Came in" (design.md 11): a row whose fact a notification of this reader, in this family and about this child, was
 * about says when it came and by which channels (the latest one). Only the reader's own inbox is looked at.
 */
async function markSent(db: Db, ctx: ChildContext, facts: Map<ChildEvent, Fact>) {
  if (!facts.size) return;
  const keys = [...new Set(facts.values())];
  const rows = await db
    .select({ facts: notifications.facts, createdAt: notifications.createdAt, channels: notifications.channels })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, ctx.userId),
        eq(notifications.familyId, ctx.familyId),
        eq(notifications.studentId, ctx.student.id),
        arrayOverlaps(notifications.facts, keys),
      ),
    )
    .orderBy(asc(notifications.createdAt));
  const latest = new Map<Fact, { at: string; channels: string[] }>();
  for (const r of rows)
    for (const f of r.facts ?? []) latest.set(f, { at: r.createdAt.toISOString(), channels: r.channels });
  for (const [row, fact] of facts) row.sent = latest.get(fact) ?? null;
}
