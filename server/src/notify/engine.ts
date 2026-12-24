import {
  addDays,
  markCondition,
  markMatches,
  periodInstance,
  periodStats,
  previousInstance,
  roundHalfUp,
} from '@marksy/core';
import type { MarkFact as CoreMarkFact, GradingScale, ISODate, PeriodContext } from '@marksy/core';
import { translator } from '@marksy/i18n';
import { getProvider } from '@marksy/registry';
import { and, arrayOverlaps, asc, desc, eq, gt, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  alertRules,
  attendance,
  behaviourEvents,
  familyStudents,
  lessons,
  lessonTagHits,
  lessonTags,
  markEvents,
  marks,
  memberships,
  notificationChannels,
  notificationQueue,
  notifications,
  sessions,
  students,
  subjects,
  userStudentAccess,
  users,
} from '../db/schema';
import type { MarkDiff } from '../db/schema';
import { childName } from '../family/children';
import { visibleStudents } from '../routes/me';
import { childContextOf } from '../students/context';
import { factOf, marksIn } from '../students/data';
import { studentScale } from '../students/scale';
import { fromLocal, localTime } from '../sync/time';
import { pushEndpointAllowed, pushSender } from './push';
import type { PushTarget } from './push';

/** A session id as stored (anything else in a device's config is not a session) */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The notification rules at work (docs/design.md 11). After every run, what the run found about a child (new and
// changed marks, absences, teachers' comments) is matched against the rules of everyone who follows the child, and
// each hit is queued for its moment: "now" at once, "evening" at 19:00 in the reader's time zone, both moved out of the
// reader's quiet hours. A tick turns what is due into inbox rows, one per reader, child and kind, so the marks of one
// run are one message. Push and Telegram delivery (M9 C, D) read the same rows.

/** A fact older than this when the rules first see it sends nothing (a server that was off for days, the first run) */
const RECENT_MS = 48 * 3_600_000;
/** A mark, absence or comment dated more than this many days before it was found sends nothing: a diary connected
 * today brings the whole year, a re-read week brings old lessons */
const RECENT_DAYS = 7;
/** The evening digest, in the reader's time zone (design.md 11: in the evening at 19:00) */
const EVENING = 19 * 60;
/** Lines in one message; the rest is "and N more" */
const MAX_LINES = 8;

/** One inbox row per reader, child and kind; the tag kinds are the tag rule's moments (tag-moments.ts) */
export type Kind =
  | 'marks'
  | 'changes'
  | 'absences'
  | 'comments'
  | 'averages'
  | 'tags'
  | 'tagsSoon'
  | 'tagsWeek'
  | 'summary'
  | 'homework';
export const TAG_KINDS: readonly Kind[] = ['tags', 'tagsSoon', 'tagsWeek'];
export type When = 'now' | 'evening' | 'weekly';

export interface QuietHours {
  on: boolean;
  /** minutes since midnight */
  from: number;
  to: number;
}

const DEFAULT_QUIET: QuietHours = { on: true, from: 22 * 60, to: 7 * 60 };

function minutesOf(hhmm: unknown): number | null {
  if (typeof hhmm !== 'string' || !/^\d\d:\d\d$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h! < 24 && m! < 60 ? h! * 60 + m! : null;
}

/** The user's quiet hours from `users.settings.quietHours` ({ on, from: "22:00", to: "07:00" }), else the default */
export function quietHoursOf(settings: Record<string, unknown>): QuietHours {
  const q = settings.quietHours;
  if (!q || typeof q !== 'object') return DEFAULT_QUIET;
  const raw = q as Record<string, unknown>;
  return {
    on: typeof raw.on === 'boolean' ? raw.on : DEFAULT_QUIET.on,
    from: minutesOf(raw.from) ?? DEFAULT_QUIET.from,
    to: minutesOf(raw.to) ?? DEFAULT_QUIET.to,
  };
}

function inQuiet(minutes: number, q: QuietHours): boolean {
  if (!q.on || q.from === q.to) return false;
  return q.from < q.to ? minutes >= q.from && minutes < q.to : minutes >= q.from || minutes < q.to;
}

/** When a hit of a rule found at `now` is delivered, in the reader's zone */
export function dueAt(when: When, now: Date, timeZone: string, quiet: QuietHours): Date {
  let at = now;
  const local = localTime(now, timeZone);
  if (when !== 'now' && local.minutes < EVENING) at = fromLocal(local.date, EVENING, timeZone);
  return outOfQuiet(at, timeZone, quiet);
}

/** The moment itself, or the end of the reader's quiet hours when it falls inside them */
export function outOfQuiet(at: Date, timeZone: string, quiet: QuietHours): Date {
  const l = localTime(at, timeZone);
  if (!inQuiet(l.minutes, quiet)) return at;
  // the end of the quiet hours: tomorrow's only when they run past midnight and it is still before midnight
  const tomorrow = quiet.from > quiet.to && l.minutes >= quiet.from;
  return fromLocal(tomorrow ? addDays(l.date, 1) : l.date, quiet.to, timeZone);
}

interface Hit {
  kind: Kind;
  eventKey: string;
  severity: 'info' | 'warning';
  item: Record<string, string>;
}

export interface Reader {
  ruleId: string;
  userId: string;
  familyId: string;
  event: string;
  condition: Record<string, unknown>;
  when: When;
  /** Only these subjects; empty: all */
  subjects: string[];
  timeZone: string;
  quiet: QuietHours;
}

/** Whether a fact about this subject is in the rule's subjects (a fact without a subject is in every rule) */
const inScope = (r: Reader, subjectId: string | null) =>
  !r.subjects.length || !subjectId || r.subjects.includes(subjectId);

/** The enabled rules about a child of everyone who may still see the child in their family (design.md 7.1) */
export async function readersOf(
  db: Db,
  studentId: string,
  fallbackZone: string,
  events: readonly (typeof alertRules.$inferSelect)['event'][] = ['mark', 'changed', 'absence', 'comment', 'average'],
): Promise<Reader[]> {
  const rows = await db
    .select({
      ruleId: alertRules.id,
      userId: alertRules.userId,
      familyId: alertRules.familyId,
      event: alertRules.event,
      condition: alertRules.condition,
      when: alertRules.when,
      scope: alertRules.scope,
      timeZone: users.timezone,
      settings: users.settings,
    })
    .from(alertRules)
    .innerJoin(users, eq(users.id, alertRules.userId))
    .innerJoin(
      memberships,
      and(eq(memberships.userId, alertRules.userId), eq(memberships.familyId, alertRules.familyId)),
    )
    .innerJoin(
      userStudentAccess,
      and(
        eq(userStudentAccess.userId, alertRules.userId),
        eq(userStudentAccess.familyId, alertRules.familyId),
        eq(userStudentAccess.studentId, alertRules.studentId),
      ),
    )
    .innerJoin(
      familyStudents,
      and(
        eq(familyStudents.familyId, alertRules.familyId),
        eq(familyStudents.studentId, alertRules.studentId),
        eq(familyStudents.status, 'active'),
      ),
    )
    .where(
      and(eq(alertRules.studentId, studentId), eq(alertRules.enabled, true), inArray(alertRules.event, [...events])),
    )
    // "now" first, so a fact two rules match is sent at the earlier moment
    .orderBy(asc(alertRules.when));
  return rows.map(({ scope, ...r }) => ({
    ...r,
    subjects: Array.isArray(scope.subjects) ? (scope.subjects as string[]) : [],
    timeZone: r.timeZone ?? fallbackZone,
    quiet: quietHoursOf(r.settings),
  }));
}

function markHit(r: Reader, scale: GradingScale | null, m: MarkFact): Hit | null {
  if (!inScope(r, m.subjectId)) return null;
  if (r.event === 'mark' && m.kind === 'new') {
    const condition = markCondition(r.condition);
    if (condition.dir !== 'any' && (!scale || !markMatches(scale, m.values, condition))) return null;
    return {
      kind: 'marks',
      eventKey: `mark:${m.id}`,
      severity: condition.dir === 'worse' ? 'warning' : 'info',
      item: { subject: m.subject, mark: m.raw, fact: `mark:${m.markId}` },
    };
  }
  if (r.event === 'changed' && m.kind !== 'new') {
    const from = m.kind === 'restored' ? '—' : (m.diff?.raw?.[0] ?? m.raw);
    const to = m.kind === 'removed' ? '—' : (m.diff?.raw?.[1] ?? m.raw);
    return {
      kind: 'changes',
      eventKey: `mark:${m.id}`,
      severity: 'info',
      item: { subject: m.subject, from, to, fact: `mark:${m.markId}` },
    };
  }
  return null;
}

export interface AverageCondition {
  dir: 'down' | 'up' | 'any';
  /** in the scale's own numbers (the default is half a by-10 point on the child's scale, family/rules.ts) */
  step: number;
  period: 'week' | 'month' | 'term' | 'year';
  minMarks: number;
}

export function averageCondition(raw: Record<string, unknown>): AverageCondition | null {
  const dir = raw.dir === 'up' || raw.dir === 'any' ? raw.dir : raw.dir === 'down' ? 'down' : null;
  const period = ['week', 'month', 'term', 'year'].includes(raw.period as string)
    ? (raw.period as AverageCondition['period'])
    : null;
  const step = typeof raw.step === 'number' && raw.step > 0 ? raw.step : null;
  const minMarks = typeof raw.minMarks === 'number' && raw.minMarks >= 1 ? Math.floor(raw.minMarks) : 1;
  return dir && period && step ? { dir, step, period, minMarks } : null;
}

/** A subject whose average moved as an average rule asks, this instance of its period against the one before */
export interface AverageMove {
  subjectId: string;
  /** the instance the move is in (its first day): sent once per subject, instance and direction */
  from: ISODate;
  prev: number;
  now: number;
  /** better or worse on this scale */
  worse: boolean;
}

/**
 * The subjects whose average moved by the rule's step over its period against the previous instance of the same kind,
 * on at least `minMarks` marks in the current one (design.md 11, the prototype's alertPreview). Pure.
 */
export function averageMoves(
  scale: GradingScale,
  c: AverageCondition,
  period: PeriodContext,
  facts: readonly CoreMarkFact[],
  subjectIds: readonly string[],
): AverageMove[] {
  const instance = periodInstance(period, c.period, 0);
  const before = instance && previousInstance(period, instance);
  if (!instance || !before) return [];
  const out: AverageMove[] = [];
  for (const subjectId of subjectIds) {
    const own = facts.filter((f) => f.subjectId === subjectId);
    const cur = periodStats(scale, own, { from: instance.from, to: instance.to });
    const prev = periodStats(scale, own, { from: before.from, to: before.to });
    if (cur.count < c.minMarks || cur.average == null || prev.average == null) continue;
    // on the averages as the screens show them, so the numbers in the message are the ones that decided
    const p = roundHalfUp(prev.average, scale.averaging.decimals);
    const n = roundHalfUp(cur.average, scale.averaging.decimals);
    const better = (n - p) * (scale.higherIsBetter ? 1 : -1);
    const enough =
      c.dir === 'down'
        ? better <= -c.step + 1e-9
        : c.dir === 'up'
          ? better >= c.step - 1e-9
          : Math.abs(better) >= c.step - 1e-9;
    if (enough) out.push({ subjectId, from: instance.from, prev: p, now: n, worse: better < 0 });
  }
  return out;
}

/** The period context of a reader (their own first day of the week), as a route would cut it */
async function readerPeriod(db: Db, now: Date, reader: Pick<Reader, 'userId' | 'familyId'>, studentId: string) {
  const [m] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, reader.userId), eq(memberships.familyId, reader.familyId)));
  return m ? ((await childContextOf(db, now, { ...reader, role: m.role }, studentId))?.period ?? null) : null;
}

interface MarkFact {
  /** the mark event: what is sent once */
  id: string;
  /** the mark itself: the fact Attention shows ("came in") */
  markId: string;
  kind: 'new' | 'changed' | 'removed' | 'restored';
  diff: MarkDiff | null;
  raw: string;
  values: number[];
  subjectId: string;
  subject: string;
}

/**
 * Matches what runs found about these children against the rules and queues the hits; every fact looked at is marked,
 * so nothing is sent twice. Returns the number of queued hits.
 */
export async function queueFound(db: Db, studentIds: readonly string[], now: Date): Promise<number> {
  let queued = 0;
  const recent = new Date(now.getTime() - RECENT_MS);
  for (const studentId of studentIds) {
    const [student] = await db
      .select({ timezone: students.timezone, providerId: students.providerId })
      .from(students)
      .where(eq(students.id, studentId));
    if (!student) continue;
    const zone = student.timezone ?? getProvider(student.providerId)?.manifest.timezone ?? 'UTC';
    const since = addDays(localTime(now, zone).date, -RECENT_DAYS);
    const readers = await readersOf(db, studentId, zone);
    const hits: { reader: Reader; hit: Hit }[] = [];

    if (readers.length) {
      const scale = await studentScale(db, studentId);
      const found: MarkFact[] = await db
        .select({
          id: markEvents.id,
          markId: markEvents.markId,
          kind: markEvents.kind,
          diff: markEvents.diff,
          raw: marks.raw,
          values: marks.values,
          subjectId: marks.subjectId,
          subject: subjects.name,
        })
        .from(markEvents)
        .innerJoin(marks, eq(marks.id, markEvents.markId))
        .innerJoin(subjects, eq(subjects.id, marks.subjectId))
        .where(
          and(
            eq(markEvents.studentId, studentId),
            isNull(markEvents.notifiedAt),
            gt(markEvents.createdAt, recent),
            gte(marks.date, since),
          ),
        )
        .orderBy(asc(marks.date), asc(markEvents.createdAt));
      const absent = await db
        .select({
          id: attendance.id,
          subjectId: attendance.subjectId,
          subject: subjects.name,
          date: attendance.date,
        })
        .from(attendance)
        .leftJoin(subjects, eq(subjects.id, attendance.subjectId))
        .where(
          and(
            eq(attendance.studentId, studentId),
            isNull(attendance.notifiedAt),
            isNull(attendance.removedAt),
            eq(attendance.status, 'absent'),
            gt(attendance.firstSeenAt, recent),
            gte(attendance.date, since),
          ),
        )
        .orderBy(asc(attendance.date));
      const comments = await db
        .select({
          id: behaviourEvents.id,
          subjectId: behaviourEvents.subjectId,
          subject: subjects.name,
          text: behaviourEvents.comment,
        })
        .from(behaviourEvents)
        .leftJoin(subjects, eq(subjects.id, behaviourEvents.subjectId))
        .where(
          and(
            eq(behaviourEvents.studentId, studentId),
            isNull(behaviourEvents.notifiedAt),
            // the teacher's comments on lessons the screens show (remarksIn, D56); never other behaviour records
            eq(behaviourEvents.category, 'lesson_comment'),
            isNull(behaviourEvents.removedAt),
            gt(behaviourEvents.firstSeenAt, recent),
            gte(behaviourEvents.date, since),
          ),
        )
        .orderBy(asc(behaviourEvents.date));

      for (const reader of readers) {
        for (const m of found) {
          const hit = markHit(reader, scale, m);
          if (hit) hits.push({ reader, hit });
        }
        if (reader.event === 'absence')
          for (const a of absent.filter((x) => inScope(reader, x.subjectId)))
            hits.push({
              reader,
              hit: {
                kind: 'absences',
                eventKey: `absence:${a.id}`,
                severity: 'info',
                item: { subject: a.subject ?? '', date: a.date },
              },
            });
        if (reader.event === 'comment')
          for (const c of comments)
            if (c.text && inScope(reader, c.subjectId))
              hits.push({
                reader,
                hit: {
                  kind: 'comments',
                  eventKey: `comment:${c.id}`,
                  severity: 'info',
                  item: { subject: c.subject ?? '', text: c.text },
                },
              });
      }

      // an average rule looks at the subjects whose marks this run touched: a move made by the run, never one the
      // calendar made by turning a week
      const averageReaders = readers.filter((r) => r.event === 'average');
      const touched = [...new Set(found.map((m) => m.subjectId))];
      if (scale && averageReaders.length && touched.length) {
        const facts = (await marksIn(db, studentId)).map(factOf);
        const names = new Map(found.map((m) => [m.subjectId, m.subject]));
        for (const reader of averageReaders) {
          const c = averageCondition(reader.condition);
          const period = c && (await readerPeriod(db, now, reader, studentId));
          if (!c || !period) continue;
          const moves = averageMoves(
            scale,
            c,
            period,
            facts,
            touched.filter((s) => inScope(reader, s)),
          ).map((move) => ({
            move,
            // once per rule, period, subject, instance and direction: an average that keeps falling all week says so
            // once, and a second average rule of the same person says its own; the key stays in the delivered row's
            // facts, which is how a later run knows (a rule belongs to one family, so families never mix)
            key: `average:${reader.ruleId}:${c.period}:${move.subjectId}:${move.from}:${move.worse ? 'down' : 'up'}`,
          }));
          const sent = moves.length
            ? new Set(
                (
                  await db
                    .select({ facts: notifications.facts })
                    .from(notifications)
                    .where(
                      and(
                        eq(notifications.userId, reader.userId),
                        arrayOverlaps(
                          notifications.facts,
                          moves.map((m) => m.key),
                        ),
                      ),
                    )
                ).flatMap((r) => r.facts ?? []),
              )
            : new Set<string>();
          for (const { move, key } of moves)
            if (!sent.has(key))
              hits.push({
                reader,
                hit: {
                  kind: 'averages',
                  eventKey: key,
                  severity: move.worse ? 'warning' : 'info',
                  item: {
                    subject: names.get(move.subjectId) ?? '',
                    from: String(move.prev),
                    to: String(move.now),
                    decimals: String(scale.averaging.decimals),
                  },
                },
              });
        }
      }
    }

    await db.transaction(async (tx) => {
      if (hits.length) {
        const rows = await tx
          .insert(notificationQueue)
          .values(
            hits.map(({ reader, hit }) => ({
              userId: reader.userId,
              familyId: reader.familyId,
              studentId,
              ruleId: reader.ruleId,
              ...hit,
              dueAt: dueAt(reader.when, now, reader.timeZone, reader.quiet),
            })),
          )
          .onConflictDoNothing()
          .returning({ id: notificationQueue.id });
        queued += rows.length;
      }
      // everything unseen about the child is looked at now, also what was too old to send
      await tx
        .update(markEvents)
        .set({ notifiedAt: now })
        .where(and(eq(markEvents.studentId, studentId), isNull(markEvents.notifiedAt)));
      await tx
        .update(attendance)
        .set({ notifiedAt: now })
        .where(and(eq(attendance.studentId, studentId), isNull(attendance.notifiedAt)));
      await tx
        .update(behaviourEvents)
        .set({ notifiedAt: now })
        .where(and(eq(behaviourEvents.studentId, studentId), isNull(behaviourEvents.notifiedAt)));
    });
  }
  return queued;
}

/** The days "Check on data" (notify.check.title) looks back over */
const CHECK_DAYS = 14;
/** Lines the check names; the count covers the rest */
const CHECK_LINES = 4;

/**
 * How often a draft rule would have fired over the last two weeks of a child's data (the prototype's alertPreview): the
 * same matching as the rules, over what is stored now instead of what a run found. Nothing is sent or marked.
 */
export async function ruleCheck(
  db: Db,
  studentId: string,
  rule: { event: string; condition: Record<string, unknown>; subjects: string[] },
  now: Date,
  /** the family whose tags a tag rule names */
  familyId?: string,
  /** whose week an average rule counts in, and whose numbers the lines use */
  userId?: string,
): Promise<{ count: number; lines: string[] }> {
  const [student] = await db
    .select({ timezone: students.timezone, providerId: students.providerId })
    .from(students)
    .where(eq(students.id, studentId));
  if (!student) return { count: 0, lines: [] };
  const zone = student.timezone ?? getProvider(student.providerId)?.manifest.timezone ?? 'UTC';
  const today = localTime(now, zone).date;
  const since = addDays(today, -CHECK_DAYS);
  const inRule = (subjectId: string | null) => !rule.subjects.length || !subjectId || rule.subjects.includes(subjectId);
  let lines: string[] = [];

  if (rule.event === 'mark') {
    const scale = await studentScale(db, studentId);
    const condition = markCondition(rule.condition);
    const rows = await db
      .select({ raw: marks.raw, values: marks.values, subjectId: marks.subjectId, subject: subjects.name })
      .from(marks)
      .innerJoin(subjects, eq(subjects.id, marks.subjectId))
      .where(
        and(eq(marks.studentId, studentId), isNull(marks.removedAt), gt(marks.date, since), lte(marks.date, today)),
      )
      .orderBy(desc(marks.date), desc(marks.firstSeenAt));
    lines = rows
      .filter((m) => inRule(m.subjectId))
      .filter((m) => condition.dir === 'any' || (!!scale && markMatches(scale, m.values, condition)))
      .map((m) => `${m.subject} ${m.raw}`);
  } else if (rule.event === 'changed') {
    const rows = await db
      .select({
        kind: markEvents.kind,
        diff: markEvents.diff,
        raw: marks.raw,
        subjectId: marks.subjectId,
        subject: subjects.name,
      })
      .from(markEvents)
      .innerJoin(marks, eq(marks.id, markEvents.markId))
      .innerJoin(subjects, eq(subjects.id, marks.subjectId))
      .where(
        and(
          eq(markEvents.studentId, studentId),
          ne(markEvents.kind, 'new'),
          gt(markEvents.createdAt, new Date(now.getTime() - CHECK_DAYS * 86_400_000)),
        ),
      )
      .orderBy(desc(markEvents.createdAt));
    lines = rows
      .filter((m) => inRule(m.subjectId))
      .map((m) => {
        const from = m.kind === 'restored' ? '—' : (m.diff?.raw?.[0] ?? m.raw);
        const to = m.kind === 'removed' ? '—' : (m.diff?.raw?.[1] ?? m.raw);
        return `${m.subject} ${from} → ${to}`;
      });
  } else if (rule.event === 'absence') {
    const rows = await db
      .select({ subjectId: attendance.subjectId, subject: subjects.name })
      .from(attendance)
      .leftJoin(subjects, eq(subjects.id, attendance.subjectId))
      .where(
        and(
          eq(attendance.studentId, studentId),
          isNull(attendance.removedAt),
          eq(attendance.status, 'absent'),
          gt(attendance.date, since),
          lte(attendance.date, today),
        ),
      )
      .orderBy(desc(attendance.date));
    lines = rows.filter((a) => inRule(a.subjectId)).map((a) => a.subject ?? '');
  } else if (rule.event === 'comment') {
    const rows = await db
      .select({ subjectId: behaviourEvents.subjectId, subject: subjects.name, text: behaviourEvents.comment })
      .from(behaviourEvents)
      .leftJoin(subjects, eq(subjects.id, behaviourEvents.subjectId))
      .where(
        and(
          eq(behaviourEvents.studentId, studentId),
          eq(behaviourEvents.category, 'lesson_comment'),
          isNull(behaviourEvents.removedAt),
          gt(behaviourEvents.date, since),
          lte(behaviourEvents.date, today),
        ),
      )
      .orderBy(desc(behaviourEvents.date));
    lines = rows.filter((c) => c.text && inRule(c.subjectId)).map((c) => c.subject ?? '');
  } else if (rule.event === 'tag' && familyId) {
    // a tag rule looks ahead: the lessons with its tags over the next two weeks, as the family's hits stand
    const tagIds = Array.isArray(rule.condition.tags) ? (rule.condition.tags as string[]) : [];
    const presets = Array.isArray(rule.condition.presetKeys) ? (rule.condition.presetKeys as string[]) : [];
    const rows = await db
      .select({
        tagId: lessonTagHits.tagId,
        presetKey: lessonTags.presetKey,
        tag: lessonTags.name,
        subjectId: lessons.subjectId,
        subject: lessons.subjectName,
      })
      .from(lessonTagHits)
      .innerJoin(lessonTags, eq(lessonTags.id, lessonTagHits.tagId))
      .innerJoin(lessons, eq(lessons.id, lessonTagHits.dueLessonId))
      .where(
        and(
          eq(lessonTagHits.studentId, studentId),
          eq(lessonTagHits.familyId, familyId),
          isNull(lessonTagHits.removedAt),
          eq(lessonTags.enabled, true),
          gte(lessonTagHits.dueDate, today),
          lte(lessonTagHits.dueDate, addDays(today, CHECK_DAYS)),
        ),
      )
      .orderBy(asc(lessonTagHits.dueDate));
    lines = rows
      .filter((h) => tagIds.includes(h.tagId) || (!!h.presetKey && presets.includes(h.presetKey)))
      .filter((h) => inRule(h.subjectId))
      .map((h) => (h.subject ? `${h.subject}: ${h.tag}` : h.tag));
  } else if (rule.event === 'average' && familyId && userId) {
    // the days of the last two weeks replayed on the marks as they stand: each move once, as a run would have sent it
    const scale = await studentScale(db, studentId);
    const c = averageCondition(rule.condition);
    const period = await readerPeriod(db, now, { userId, familyId }, studentId);
    if (scale && c && period) {
      const all = await marksIn(db, studentId);
      const names = new Map(all.map((m) => [m.subjectId, m.subjectName]));
      const subjectIds = [...names.keys()].filter(inRule);
      const facts = all.map(factOf);
      const seen = new Map<string, AverageMove>();
      for (let day = addDays(today, -CHECK_DAYS + 1); day <= today; day = addDays(day, 1)) {
        const asOf = facts.filter((f) => f.date <= day);
        for (const move of averageMoves(scale, c, { ...period, today: day }, asOf, subjectIds))
          seen.set(`${move.subjectId}:${move.from}:${move.worse}`, move);
      }
      const [who] = await db.select({ locale: users.locale }).from(users).where(eq(users.id, userId));
      lines = [...seen.values()].reverse().map((m) =>
        line(
          'averages',
          {
            subject: names.get(m.subjectId) ?? '',
            from: String(m.prev),
            to: String(m.now),
            decimals: String(scale.averaging.decimals),
          },
          who?.locale ?? 'en',
        ),
      );
    }
  }
  return { count: lines.length, lines: lines.filter(Boolean).slice(0, CHECK_LINES) };
}

/** A lesson's day in the reader's language: "Thu 26 Dec" */
function dayOf(date: string | undefined, locale: string): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

function line(kind: Kind, item: Record<string, string>, locale: string): string {
  switch (kind) {
    case 'tags':
    case 'tagsSoon':
    case 'tagsWeek': {
      // "Algebra: Test, Thu 26 Dec": the subject as the diary names it, the family's tag, the day of the lesson
      const what = [item.tag, dayOf(item.date, locale)].filter(Boolean).join(', ');
      return item.subject ? `${item.subject}: ${what}` : what;
    }
    case 'marks':
      return `${item.subject} ${item.mark}`;
    case 'changes':
      return `${item.subject} ${item.from} → ${item.to}`;
    case 'absences':
      return item.subject ?? '';
    case 'comments':
      return item.subject ? `${item.subject}: ${item.text}` : (item.text ?? '');
    case 'summary':
    case 'homework':
      // written in the reader's language when its moment came (summary.ts, homework.ts)
      return item.text ?? '';
    case 'averages': {
      // "Physics 8.1 → 7.4", in the reader's numbers with the scale's decimals
      const d = Number(item.decimals ?? 1);
      const f = new Intl.NumberFormat(locale, { minimumFractionDigits: d, maximumFractionDigits: d });
      const n = (v: string | undefined) => (v && Number.isFinite(Number(v)) ? f.format(Number(v)) : '—');
      return `${item.subject} ${n(item.from)} → ${n(item.to)}`;
    }
  }
}

/** The message of one reader about one child and one kind: i18n keys, the count and the diary's own words */
export function messageOf(
  kind: Kind,
  studentId: string,
  items: readonly Record<string, string>[],
  /** the reader's language, for the days of the tag kinds */
  locale = 'en',
): { title: string; body: string | null; params: Record<string, string | number>; link: string } {
  // the tag kinds list lessons by their day
  const ordered = TAG_KINDS.includes(kind)
    ? [...items].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
    : items;
  const lines = [...new Set(ordered.map((i) => line(kind, i, locale)).filter(Boolean))];
  const shown = lines.slice(0, MAX_LINES).join(' · ');
  const more = lines.length - Math.min(lines.length, MAX_LINES);
  const first = ordered[0]?.date;
  return {
    title: `notify.${kind}.title`,
    body: shown ? (more ? `notify.list.more` : `notify.list`) : null,
    // a tag line is a lesson (two moments of one lesson are one line); the other kinds count their facts
    params: { count: TAG_KINDS.includes(kind) ? lines.length : items.length, list: shown, ...(more && { more }) },
    link:
      kind === 'marks' || kind === 'summary'
        ? `/s/${studentId}/marks`
        : kind === 'averages'
          ? `/s/${studentId}/subjects`
          : TAG_KINDS.includes(kind) || kind === 'homework'
            ? `/s/${studentId}/schedule${first ? `?day=${first}` : ''}`
            : `/s/${studentId}/events`,
  };
}

/** Whether the user may still see the child in that family (an access can end while a hit waits for the evening) */
async function stillSees(db: Db, userId: string, familyId: string, studentId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: userStudentAccess.studentId })
    .from(userStudentAccess)
    .innerJoin(memberships, and(eq(memberships.userId, userId), eq(memberships.familyId, familyId)))
    .innerJoin(
      familyStudents,
      and(
        eq(familyStudents.familyId, familyId),
        eq(familyStudents.studentId, studentId),
        eq(familyStudents.status, 'active'),
      ),
    )
    .where(
      and(
        eq(userStudentAccess.userId, userId),
        eq(userStudentAccess.familyId, familyId),
        eq(userStudentAccess.studentId, studentId),
      ),
    );
  return !!row;
}

/** The queued rows that still hold: a tag moment's hit is still there, for the same day; every other row */
async function stillTagged<T extends { item: Record<string, string> }>(
  db: Pick<Db, 'select'>,
  rows: readonly T[],
): Promise<T[]> {
  const ids = rows.flatMap((r) => (r.item.hit ? [r.item.hit] : []));
  if (!ids.length) return [...rows];
  const live = new Map(
    (
      await db
        .select({ id: lessonTagHits.id, dueDate: lessonTagHits.dueDate, tagEnabled: lessonTags.enabled })
        .from(lessonTagHits)
        .innerJoin(lessonTags, eq(lessonTags.id, lessonTagHits.tagId))
        .where(and(inArray(lessonTagHits.id, ids), isNull(lessonTagHits.removedAt)))
    ).map((h) => [h.id, h]),
  );
  return rows.filter((r) => {
    if (!r.item.hit) return true;
    const h = live.get(r.item.hit);
    return !!h && h.tagEnabled && h.dueDate === r.item.date;
  });
}

/** Turns every queued hit that is due into inbox rows: one per reader, child and kind. Returns the rows written. */
export async function deliverDue(db: Db, now: Date): Promise<number> {
  // a hit of a rule switched off or deleted while it waited is dropped (the routes drop it too)
  await db
    .delete(notificationQueue)
    .where(
      and(
        lte(notificationQueue.dueAt, now),
        sql`not exists (select 1 from ${alertRules} where ${alertRules.id} = ${notificationQueue.ruleId} and ${alertRules.enabled})`,
      ),
    );
  const due = await db
    .select({
      id: notificationQueue.id,
      userId: notificationQueue.userId,
      familyId: notificationQueue.familyId,
      studentId: notificationQueue.studentId,
      kind: notificationQueue.kind,
    })
    .from(notificationQueue)
    .where(lte(notificationQueue.dueAt, now))
    .orderBy(asc(notificationQueue.createdAt));
  const groups = new Map<string, (typeof due)[number][]>();
  for (const row of due) {
    const key = `${row.userId}|${row.familyId}|${row.studentId}|${row.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  let written = 0;
  for (const group of groups.values()) {
    const first = group[0]!;
    const sees = await stillSees(db, first.userId, first.familyId, first.studentId);
    const row = await db.transaction(async (tx) => {
      // taking the rows is deleting them: a second delivery running at the same time (a run's end and the tick) waits
      // for this one and finds nothing, so a hit is never written twice
      const taken = (
        await tx
          .delete(notificationQueue)
          .where(
            inArray(
              notificationQueue.id,
              group.map((r) => r.id),
            ),
          )
          .returning()
      ).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
      // a tag moment waited for its time: the lesson may have gone or moved since, and then it says nothing
      const rows = await stillTagged(tx, taken);
      const head = rows[0];
      if (!sees || !head) return null;
      const [reader] = await tx.select({ locale: users.locale }).from(users).where(eq(users.id, head.userId));
      const message = messageOf(
        head.kind as Kind,
        head.studentId,
        rows.map((r) => r.item),
        reader?.locale ?? 'en',
      );
      const [inserted] = await tx
        .insert(notifications)
        .values({
          userId: head.userId,
          familyId: head.familyId,
          studentId: head.studentId,
          ruleId: head.ruleId,
          eventKey: `notify:${head.eventKey}`,
          // the facts as Attention names them: the mark (not its event), the absence, the comment; a mark hit queued
          // before facts were kept names only its event, which Attention never shows, so it is left out
          facts: [
            ...new Set(
              rows.flatMap((r) => (r.item.fact ? [r.item.fact] : r.eventKey.startsWith('mark:') ? [] : [r.eventKey])),
            ),
          ],
          severity: rows.some((r) => r.severity === 'warning') ? 'warning' : 'info',
          ...message,
          createdAt: now,
        })
        .returning();
      written++;
      return inserted
        ? { row: inserted, ruleIds: [...new Set(rows.flatMap((r) => (r.ruleId ? [r.ruleId] : [])))] }
        : null;
    });
    // the inbox row is written whatever happens next; push goes out after it, outside the transaction
    if (row) await pushOut(db, row.row, row.ruleIds, now).catch(() => undefined);
  }
  return written;
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Times among a notice's parameters as the inbox shows them (web/src/lib/inbox.ts, readableParams) */
export function readableParams(
  params: Record<string, string | number>,
  timeZone: string,
  locale: string,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params))
    out[key] =
      typeof value === 'string' && ISO_TIME.test(value)
        ? new Intl.DateTimeFormat(locale, {
            timeZone,
            day: 'numeric',
            month: 'long',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          }).format(new Date(value))
        : value;
  return out;
}

/**
 * Sends an inbox row to every device the user turned push on for (design.md 11), in the user's language, the child's
 * name first for anyone who sees more than one child. A rule may name its channel: one meant for Telegram only does not
 * push. A device that dropped its subscription is removed; a failure leaves the row in the inbox, never retried.
 */
export async function pushOut(
  db: Db,
  row: typeof notifications.$inferSelect,
  ruleIds: string[],
  now: Date,
  /** an admin notice's zone: a time among its parameters ("after {until}") is written as the inbox writes it */
  timeZone?: string,
): Promise<void> {
  const sender = pushSender();
  if (!sender) return;
  if (ruleIds.length) {
    const channels = await db
      .select({ channel: alertRules.channel })
      .from(alertRules)
      .where(inArray(alertRules.id, ruleIds));
    if (channels.length && channels.every((c) => c.channel === 'telegram')) return;
  }
  const devices = await db
    .select({ id: notificationChannels.id, config: notificationChannels.config })
    .from(notificationChannels)
    .where(
      and(
        eq(notificationChannels.userId, row.userId),
        eq(notificationChannels.type, 'webpush'),
        eq(notificationChannels.enabled, true),
      ),
    );
  // a device sends only while the session it was turned on in lasts (signed out, expired or ended by a restore: the
  // device may be someone else's now), and only to a browser's push service; anything else is removed
  const sessionOf = (config: unknown) => (config as { session?: unknown } | null)?.session;
  const ids = devices.map((d) => sessionOf(d.config)).filter((s): s is string => typeof s === 'string' && UUID.test(s));
  const live = new Set(
    ids.length
      ? (
          await db
            .select({ id: sessions.id })
            .from(sessions)
            .where(and(inArray(sessions.id, ids), eq(sessions.userId, row.userId), gt(sessions.expiresAt, now)))
        ).map((s) => s.id)
      : [],
  );
  const stale = devices.filter((d) => {
    const s = sessionOf(d.config);
    const endpoint = (d.config as { endpoint?: unknown } | null)?.endpoint;
    return typeof s !== 'string' || !live.has(s) || typeof endpoint !== 'string' || !pushEndpointAllowed(endpoint);
  });
  if (stale.length)
    await db.delete(notificationChannels).where(
      inArray(
        notificationChannels.id,
        stale.map((d) => d.id),
      ),
    );
  const ready = devices.filter((d) => !stale.includes(d));
  if (!ready.length) return;
  const [user] = await db.select({ locale: users.locale }).from(users).where(eq(users.id, row.userId));
  const locale = user?.locale ?? 'en';
  const t = translator(locale);
  const params = timeZone ? readableParams(row.params ?? {}, timeZone, locale) : (row.params ?? {});
  let title = t(row.title, params);
  if (row.studentId && row.familyId) {
    const seen = await visibleStudents(db, row.userId, row.familyId);
    const child = seen.find((s) => s.student.id === row.studentId);
    // the access ended since the row was written: nothing leaves the server
    if (!child) return;
    if (seen.length > 1) title = t('notify.push.titleFor', { name: childName(child.student), title });
  }
  // the same text as the inbox, a teacher's comment word for word included (the owner's decision, 2026-12-24)
  const message = {
    title,
    body: row.body ? t(row.body, params) : '',
    url: row.link ?? '/inbox',
    tag: row.id,
  };
  let sent = false;
  for (const device of ready) {
    const target = device.config as unknown as PushTarget;
    if (typeof target?.endpoint !== 'string' || !target.keys) continue;
    const result = await sender.send(target, message);
    if (result === 'sent') sent = true;
    if (result === 'gone') await db.delete(notificationChannels).where(eq(notificationChannels.id, device.id));
  }
  if (sent)
    await db
      .update(notifications)
      .set({ channels: ['push'], sentAt: now })
      .where(eq(notifications.id, row.id));
}
