import { addDays } from '@marksy/core';
import type { ISODate } from '@marksy/core';
import { translator } from '@marksy/i18n';
import { getProvider } from '@marksy/registry';
import { and, eq, gte, isNotNull, isNull, lt } from 'drizzle-orm';
import type { Db } from '../db/client';
import { alertRules, lessons, memberships, notificationQueue, notifications, students, users } from '../db/schema';
import { childContextOf } from '../students/context';
import { lessonsIn } from '../students/data';
import { localTime } from '../sync/time';
import { outOfQuiet, readersOf } from './engine';

// The homework digest (docs/design.md 11 and 6.5): every evening at the rule's time (19:00 unless it says otherwise,
// by the school's clock) before a day with lessons, one message per reader and child: tomorrow's lessons in order,
// each with its homework (the diary's, the family's own, and what an earlier lesson set for that day), then what is not
// marked ready yet. A lesson that will not take place is left out; a day without lessons sends nothing. Written when its
// moment comes, in the reader's language; a moment inside the reader's quiet hours, or one the server was off for, is
// not sent later (by morning "tomorrow" is today).

/** The rule's time when it does not say */
export const DIGEST_AT = '19:00';
/** A homework text in the message is cut here */
const MAX_HOMEWORK = 80;
/** Lessons named in the message; the timetable has the rest */
const MAX_LESSONS = 10;

const clip = (s: string) => (s.length > MAX_HOMEWORK ? `${s.slice(0, MAX_HOMEWORK - 1).trimEnd()}…` : s);
const minutesOf = (hhmm: unknown) => {
  const m = typeof hhmm === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Tomorrow's lessons of one child for one reader, as text in their language; null: no lessons tomorrow */
export async function homeworkDigest(
  db: Db,
  now: Date,
  reader: { userId: string; familyId: string; role: 'admin' | 'parent' | 'student'; locale: string },
  studentId: string,
): Promise<{ date: ISODate; text: string } | null> {
  const ctx = await childContextOf(db, now, reader, studentId);
  if (!ctx) return null;
  const date = addDays(ctx.today, 1);
  const day = (await lessonsIn(db, ctx, { from: date, to: date })).filter((l) => !l.cancelled);
  if (!day.length) return null;
  const t = translator(reader.locale);

  // homework an earlier lesson set for that day (a diary that shows it where it was set, homeworkDueDate)
  const earlier = await db
    .select({ subjectId: lessons.subjectId, homework: lessons.homework })
    .from(lessons)
    .where(
      and(
        eq(lessons.studentId, studentId),
        isNull(lessons.removedAt),
        eq(lessons.homeworkDueDate, date),
        lt(lessons.date, date),
        gte(lessons.date, addDays(date, -14)),
        isNotNull(lessons.homework),
      ),
    );

  // one line per subject, in the order of its first lesson
  const bySubject = new Map<string, { name: string; homework: string[]; ready: boolean }>();
  for (const l of day) {
    const s = bySubject.get(l.subjectId) ?? { name: l.subjectName, homework: [], ready: true };
    const own = [l.homework, ...l.ownHomework.map((h) => h.text)];
    for (const h of own) if (h?.trim() && !s.homework.includes(h.trim())) s.homework.push(h.trim());
    s.ready &&= !!l.ready;
    bySubject.set(l.subjectId, s);
  }
  for (const e of earlier) {
    const s = bySubject.get(e.subjectId);
    const h = e.homework?.trim();
    if (s && h && !s.homework.includes(h)) s.homework.push(h);
  }
  const subjects = [...bySubject.values()];
  const lines = subjects
    .slice(0, MAX_LESSONS)
    .map((s) =>
      s.homework.length
        ? t('notify.homework.line', { subject: s.name, homework: clip(s.homework.join('; ')) })
        : s.name,
    );
  const open = subjects.filter((s) => !s.ready).map((s) => s.name);
  // "Not marked ready: Algebra, English" (6.5, neutral copy); "Everything is marked ready" when it is
  lines.push(open.length ? t('notify.homework.open', { list: open.join(', ') }) : t('notify.homework.allReady'));
  return { date, text: lines.join(' · ') };
}

/** The tick's part: the digests whose moment has come today, queued for now */
export async function queueHomeworkDigests(db: Db, now: Date): Promise<number> {
  const kids = await db
    .selectDistinct({ studentId: alertRules.studentId })
    .from(alertRules)
    .where(and(eq(alertRules.event, 'homework'), eq(alertRules.enabled, true)));
  let queued = 0;
  for (const { studentId } of kids) {
    const [student] = await db
      .select({ timezone: students.timezone, providerId: students.providerId })
      .from(students)
      .where(eq(students.id, studentId));
    if (!student) continue;
    const zone = student.timezone ?? getProvider(student.providerId)?.manifest.timezone ?? 'UTC';
    for (const reader of await readersOf(db, studentId, zone, ['homework'])) {
      // the moment: the rule's time by the school's clock, the clock "tomorrow" is cut by, until the day ends; inside
      // the reader's quiet hours it is not sent (by morning the list would be about today)
      const at = minutesOf(reader.condition.time) ?? minutesOf(DIGEST_AT)!;
      const local = localTime(now, zone);
      if (local.minutes < at) continue;
      if (outOfQuiet(now, reader.timeZone, reader.quiet).getTime() > now.getTime()) continue;
      const date = addDays(local.date, 1);
      // once per rule and day: waiting in the queue, or already in the inbox
      const eventKey = `homework:${reader.ruleId}:${date}`;
      const [queuedBefore] = await db
        .select({ id: notificationQueue.id })
        .from(notificationQueue)
        .where(and(eq(notificationQueue.userId, reader.userId), eq(notificationQueue.eventKey, eventKey)));
      const [sentBefore] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.userId, reader.userId), eq(notifications.eventKey, `notify:${eventKey}`)));
      if (queuedBefore || sentBefore) continue;
      const [who] = await db
        .select({ role: memberships.role, locale: users.locale })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.userId, reader.userId), eq(memberships.familyId, reader.familyId)));
      if (!who) continue;
      // a day without lessons is looked at again on the next tick: a timetable read late that evening still counts
      const digest = await homeworkDigest(db, now, { ...reader, role: who.role, locale: who.locale }, studentId);
      if (!digest || digest.date !== date) continue;
      const inserted = await db
        .insert(notificationQueue)
        .values({
          userId: reader.userId,
          familyId: reader.familyId,
          studentId,
          ruleId: reader.ruleId,
          kind: 'homework',
          eventKey,
          severity: 'info',
          item: { text: digest.text, date: digest.date },
          dueAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: notificationQueue.id });
      queued += inserted.length;
    }
  }
  return queued;
}
