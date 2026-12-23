import { addDays, markCondition, markMatches } from '@marksy/core';
import type { GradingScale } from '@marksy/core';
import { getProvider } from '@marksy/registry';
import { and, asc, eq, gt, gte, inArray, isNull, lte } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  alertRules,
  attendance,
  behaviourEvents,
  familyStudents,
  markEvents,
  marks,
  memberships,
  notificationQueue,
  notifications,
  students,
  subjects,
  userStudentAccess,
  users,
} from '../db/schema';
import type { MarkDiff } from '../db/schema';
import { studentScale } from '../students/scale';
import { fromLocal, localTime } from '../sync/time';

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

export type Kind = 'marks' | 'changes' | 'absences' | 'comments';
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

interface Reader {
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
async function readersOf(db: Db, studentId: string, fallbackZone: string): Promise<Reader[]> {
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
      and(
        eq(alertRules.studentId, studentId),
        eq(alertRules.enabled, true),
        inArray(alertRules.event, ['mark', 'changed', 'absence', 'comment']),
      ),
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
      item: { subject: m.subject, mark: m.raw },
    };
  }
  if (r.event === 'changed' && m.kind !== 'new') {
    const from = m.kind === 'restored' ? '—' : (m.diff?.raw?.[0] ?? m.raw);
    const to = m.kind === 'removed' ? '—' : (m.diff?.raw?.[1] ?? m.raw);
    return { kind: 'changes', eventKey: `mark:${m.id}`, severity: 'info', item: { subject: m.subject, from, to } };
  }
  return null;
}

interface MarkFact {
  id: string;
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

function line(kind: Kind, item: Record<string, string>): string {
  switch (kind) {
    case 'marks':
      return `${item.subject} ${item.mark}`;
    case 'changes':
      return `${item.subject} ${item.from} → ${item.to}`;
    case 'absences':
      return item.subject ?? '';
    case 'comments':
      return item.subject ? `${item.subject}: ${item.text}` : (item.text ?? '');
  }
}

/** The message of one reader about one child and one kind: i18n keys, the count and the diary's own words */
export function messageOf(
  kind: Kind,
  studentId: string,
  items: readonly Record<string, string>[],
): { title: string; body: string | null; params: Record<string, string | number>; link: string } {
  const lines = [...new Set(items.map((i) => line(kind, i)).filter(Boolean))];
  const shown = lines.slice(0, MAX_LINES).join(' · ');
  const more = lines.length - Math.min(lines.length, MAX_LINES);
  return {
    title: `notify.${kind}.title`,
    body: shown ? (more ? `notify.list.more` : `notify.list`) : null,
    params: { count: items.length, list: shown, ...(more && { more }) },
    link: kind === 'marks' ? `/s/${studentId}/marks` : `/s/${studentId}/events`,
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

/** Turns every queued hit that is due into inbox rows: one per reader, child and kind. Returns the rows written. */
export async function deliverDue(db: Db, now: Date): Promise<number> {
  const due = await db
    .select()
    .from(notificationQueue)
    .where(lte(notificationQueue.dueAt, now))
    .orderBy(asc(notificationQueue.createdAt));
  const groups = new Map<string, (typeof due)[number][]>();
  for (const row of due) {
    const key = `${row.userId}|${row.familyId}|${row.studentId}|${row.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  let written = 0;
  for (const rows of groups.values()) {
    const first = rows[0]!;
    const sees = await stillSees(db, first.userId, first.familyId, first.studentId);
    await db.transaction(async (tx) => {
      if (sees) {
        const message = messageOf(
          first.kind as Kind,
          first.studentId,
          rows.map((r) => r.item),
        );
        await tx.insert(notifications).values({
          userId: first.userId,
          familyId: first.familyId,
          studentId: first.studentId,
          ruleId: first.ruleId,
          eventKey: `notify:${first.eventKey}`,
          severity: rows.some((r) => r.severity === 'warning') ? 'warning' : 'info',
          ...message,
          createdAt: now,
        });
        written++;
      }
      await tx.delete(notificationQueue).where(
        inArray(
          notificationQueue.id,
          rows.map((r) => r.id),
        ),
      );
    });
  }
  return written;
}
