import { addDays, weekdayOf } from '@marksy/core';
import type { ISODate } from '@marksy/core';
import { getProvider } from '@marksy/registry';
import { and, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { alertRules, lessons, lessonTagHits, lessonTags, notificationQueue, students } from '../db/schema';
import { fromLocal, localTime } from '../sync/time';
import { dueAt, outOfQuiet, readersOf } from './engine';
import type { Kind, Reader } from './engine';

// The tag rule's moments (docs/design.md 11, 6.3): tags never notify, a rule that names them does, at the moments it
// chose. "When it first appears" goes with what a run found; "N days before", "the evening before" and the list of the
// coming week are queued for their time as soon as the hit is known, and the 5-minute tick queues the moments of hits
// and rules that changed since. A moment whose time has passed is never queued; a queued one whose lesson went or moved
// says nothing when it comes (deliverDue).

/** A fact older than this when the rules first see it sends nothing, as for marks */
const RECENT_MS = 48 * 3_600_000;
/** The evening before and "N days before" come at 19:00 in the reader's zone, with the evening digest */
const EVENING = 19 * 60;
/** The list of the coming week comes at 09:00 on the first day of the school's weekend (design.md 11: Saturday 09:00) */
const WEEK_LIST = 9 * 60;
/** "N days before" when the rule does not say */
const DAYS_BEFORE = 3;

export type Moment = 'new' | 'before' | 'evening' | 'saturday';

/** The day the list of the coming week names this lesson: the last weekend start within the seven days before it */
export function weekListDay(due: ISODate, weekend: readonly number[]): ISODate | null {
  const starts = weekend.filter((d) => !weekend.includes((d + 6) % 7));
  for (let back = 1; back <= 7; back++) {
    const day = addDays(due, -back);
    if (starts.includes(weekdayOf(day))) return day;
  }
  return null;
}

interface TagRuleCondition {
  tags: string[];
  presetKeys: string[];
  moments: Moment[];
  daysBefore: number;
}

function tagCondition(raw: Record<string, unknown>): TagRuleCondition {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    tags: list(raw.tags),
    presetKeys: list(raw.presetKeys),
    moments: list(raw.moments).filter((m): m is Moment => ['new', 'before', 'evening', 'saturday'].includes(m)),
    daysBefore: typeof raw.daysBefore === 'number' && raw.daysBefore >= 1 ? raw.daysBefore : DAYS_BEFORE,
  };
}

/** When each moment of a hit comes for a reader, and which inbox row it joins; null for a moment already past */
export function momentsOf(
  c: { moments: readonly Moment[]; daysBefore: number },
  hit: { dueDate: ISODate; fresh: boolean },
  reader: Pick<Reader, 'when' | 'timeZone' | 'quiet'>,
  weekend: readonly number[],
  now: Date,
): { moment: Moment; kind: Kind; at: Date }[] {
  const out: { moment: Moment; kind: Kind; at: Date }[] = [];
  const later = (day: ISODate | null, minutes: number) => {
    if (!day) return null;
    const at = fromLocal(day, minutes, reader.timeZone);
    return at > now ? outOfQuiet(at, reader.timeZone, reader.quiet) : null;
  };
  for (const moment of c.moments) {
    if (moment === 'new') {
      if (hit.fresh) out.push({ moment, kind: 'tags', at: dueAt(reader.when, now, reader.timeZone, reader.quiet) });
      continue;
    }
    const at =
      moment === 'before'
        ? later(addDays(hit.dueDate, -c.daysBefore), EVENING)
        : moment === 'evening'
          ? later(addDays(hit.dueDate, -1), EVENING)
          : later(weekListDay(hit.dueDate, weekend), WEEK_LIST);
    if (at) out.push({ moment, kind: moment === 'saturday' ? 'tagsWeek' : 'tagsSoon', at });
  }
  return out;
}

/**
 * Queues the tag moments of these children's rules. `found`: called after a run, so a hit the run found and the rules
 * have not seen counts as new; every such hit is then marked seen. Returns the number of rows queued.
 */
export async function queueTagMoments(
  db: Db,
  studentIds: readonly string[],
  now: Date,
  opts: { found?: boolean } = {},
): Promise<number> {
  let queued = 0;
  const recent = new Date(now.getTime() - RECENT_MS);
  for (const studentId of studentIds) {
    const [student] = await db
      .select({ timezone: students.timezone, providerId: students.providerId })
      .from(students)
      .where(eq(students.id, studentId));
    if (!student) continue;
    const manifest = getProvider(student.providerId)?.manifest;
    const zone = student.timezone ?? manifest?.timezone ?? 'UTC';
    const weekend = manifest?.calendar.weekend ?? [];
    const today = localTime(now, zone).date;
    const readers = await readersOf(db, studentId, zone, ['tag']);
    const rows: (typeof notificationQueue.$inferInsert)[] = [];
    const families = [...new Set(readers.map((r) => r.familyId))];
    if (families.length) {
      const hits = await db
        .select({
          id: lessonTagHits.id,
          familyId: lessonTagHits.familyId,
          tagId: lessonTagHits.tagId,
          dueDate: lessonTagHits.dueDate,
          createdAt: lessonTagHits.createdAt,
          notifiedAt: lessonTagHits.notifiedAt,
          tag: lessonTags.name,
          presetKey: lessonTags.presetKey,
          subjectId: lessons.subjectId,
          subject: lessons.subjectName,
        })
        .from(lessonTagHits)
        .innerJoin(lessonTags, eq(lessonTags.id, lessonTagHits.tagId))
        .innerJoin(lessons, eq(lessons.id, lessonTagHits.dueLessonId))
        .where(
          and(
            eq(lessonTagHits.studentId, studentId),
            inArray(lessonTagHits.familyId, families),
            isNull(lessonTagHits.removedAt),
            eq(lessonTags.enabled, true),
            gte(lessonTagHits.dueDate, today),
          ),
        );
      for (const reader of readers) {
        const c = tagCondition(reader.condition);
        for (const h of hits) {
          if (h.familyId !== reader.familyId) continue;
          if (!c.tags.includes(h.tagId) && !(h.presetKey && c.presetKeys.includes(h.presetKey))) continue;
          if (reader.subjects.length && h.subjectId && !reader.subjects.includes(h.subjectId)) continue;
          const fresh = !!opts.found && h.notifiedAt === null && h.createdAt > recent;
          for (const m of momentsOf(c, { dueDate: h.dueDate, fresh }, reader, weekend, now))
            rows.push({
              userId: reader.userId,
              familyId: reader.familyId,
              studentId,
              ruleId: reader.ruleId,
              kind: m.kind,
              eventKey: `tag:${h.id}:${m.moment}`,
              severity: 'info',
              item: { subject: h.subject ?? '', tag: h.tag, date: h.dueDate, hit: h.id, fact: `tag:${h.id}` },
              dueAt: m.at,
            });
        }
      }
    }
    await db.transaction(async (tx) => {
      if (rows.length) {
        const inserted = await tx
          .insert(notificationQueue)
          .values(rows)
          .onConflictDoNothing()
          .returning({ id: notificationQueue.id });
        queued += inserted.length;
      }
      // what a run found is looked at now, also what no rule wanted
      if (opts.found)
        await tx
          .update(lessonTagHits)
          .set({ notifiedAt: now })
          .where(and(eq(lessonTagHits.studentId, studentId), isNull(lessonTagHits.notifiedAt)));
    });
  }
  return queued;
}

/** The tick's part: the moments of every child someone has an enabled tag rule about */
export async function queueAllTagMoments(db: Db, now: Date): Promise<number> {
  const kids = await db
    .selectDistinct({ studentId: alertRules.studentId })
    .from(alertRules)
    .where(and(eq(alertRules.event, 'tag'), eq(alertRules.enabled, true)));
  return queueTagMoments(
    db,
    kids.map((k) => k.studentId),
    now,
  );
}
