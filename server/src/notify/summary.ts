import {
  compareSubjects,
  formatAverage,
  marksSummary,
  periodInstance,
  previousInstance,
  shortRange,
} from '@marksy/core';
import type { ISODate } from '@marksy/core';
import { CATALOGS, languageOf, translator } from '@marksy/i18n';
import { getProvider } from '@marksy/registry';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { alertRules, memberships, notificationQueue, notifications, students, users } from '../db/schema';
import { childContextOf } from '../students/context';
import { absencesIn, factOf, marksIn, subjectsOf } from '../students/data';
import { localTime } from '../sync/time';
import { outOfQuiet, readersOf } from './engine';

// The weekly summary (docs/design.md 11): at 18:00 (school time) on the last day of the reader's week ("Sunday 18:00" where the week
// starts on Monday), one message per reader and child about the week that ends that day, the "Week" period of Marks
// for that reader: the marks, their average against the week before, the subjects whose average moved by the family's
// step on enough marks (as on Attention), and the absences. A week with no mark and no absence sends nothing. Written
// when its moment comes, in the reader's language, so it says what is stored then; a moment the server was off for is
// not sent the next day.

/** The summary's hour on the last day of the week, in the reader's zone */
export const SUMMARY_AT = 18 * 60;
/** Subjects named per direction */
const MOVERS = 3;

/** The summary of one child's week for one reader, as text in their language; null: nothing to say */
export async function weekSummary(
  db: Db,
  now: Date,
  reader: { userId: string; familyId: string; role: 'admin' | 'parent' | 'student'; locale: string },
  studentId: string,
): Promise<{ from: ISODate; to: ISODate; text: string } | null> {
  const ctx = await childContextOf(db, now, reader, studentId);
  const week = ctx && periodInstance(ctx.period, 'week', 0);
  if (!ctx || !week) return null;
  const t = translator(reader.locale);
  const intl = languageOf(reader.locale)?.intl ?? reader.locale;
  const catalog = CATALOGS[reader.locale] ?? {};
  const months = Array.from({ length: 12 }, (_, i) => catalog[`date.monthShort.${i + 1}`]);
  const style = { locale: intl, months: months.every(Boolean) ? (months as string[]) : null };
  const days = { from: week.from, to: week.end };
  const parts: string[] = [];

  let marksCount = 0;
  if (ctx.scale) {
    const scale = ctx.scale;
    const all = await marksIn(db, studentId);
    const facts = all.map(factOf);
    const before = previousInstance(ctx.period, week);
    const prev = before && { from: before.from, to: before.end };
    const s = marksSummary(scale, facts, days, prev);
    marksCount = s.count;
    if (s.count) {
      parts.push(t('notify.summary.marks', { count: s.count }));
      const average = formatAverage(scale, s.average, intl);
      parts.push(
        s.prev?.average != null
          ? t('notify.summary.average', { average, prev: formatAverage(scale, s.prev.average, intl) })
          : t('notify.summary.averageOnly', { average }),
      );
      const rules = ctx.rules;
      const subjectRows = await subjectsOf(db, ctx);
      const moved =
        rules && prev
          ? compareSubjects(
              scale,
              facts,
              subjectRows.map((x) => x.id),
              days,
              prev,
            )
              .filter((r) => r.delta != null && (r.trend === 'up' || r.trend === 'down'))
              .filter((r) => Math.abs(r.delta!) >= rules.dropStep && r.count >= rules.dropMinMarks)
              .sort((a, b) => Math.abs(b.delta!) - Math.abs(a.delta!))
          : [];
      const names = (trend: 'up' | 'down') =>
        moved
          .filter((r) => r.trend === trend)
          .slice(0, MOVERS)
          .flatMap((r) => subjectRows.find((x) => x.id === r.subjectId)?.name ?? []);
      const up = names('up');
      const down = names('down');
      if (up.length) parts.push(t('notify.summary.up', { list: up.join(', ') }));
      if (down.length) parts.push(t('notify.summary.down', { list: down.join(', ') }));
    }
  }
  const absences = (await absencesIn(db, ctx, days)).filter((a) => a.status === 'absent').length;
  if (absences) parts.push(t('notify.summary.absences', { count: absences }));
  if (!marksCount && !absences) return null;
  // "14–20 Dec · 12 marks · average 7.8, was 8.1 · down: Physics · 2 absences" (the prototype's weekly summary)
  const range = shortRange(week.from, week.end, style);
  return { from: week.from, to: week.end, text: [range, ...parts].join(' · ') };
}

/** The tick's part: the summaries whose moment has come, queued for now (or the end of the reader's quiet hours) */
export async function queueWeeklySummaries(db: Db, now: Date): Promise<number> {
  const kids = await db
    .selectDistinct({ studentId: alertRules.studentId })
    .from(alertRules)
    .where(and(eq(alertRules.event, 'summary'), eq(alertRules.enabled, true)));
  let queued = 0;
  for (const { studentId } of kids) {
    const [student] = await db
      .select({ timezone: students.timezone, providerId: students.providerId })
      .from(students)
      .where(eq(students.id, studentId));
    if (!student) continue;
    const zone = student.timezone ?? getProvider(student.providerId)?.manifest.timezone ?? 'UTC';
    for (const reader of await readersOf(db, studentId, zone, ['summary'])) {
      const [who] = await db
        .select({ role: memberships.role, locale: users.locale })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.userId, reader.userId), eq(memberships.familyId, reader.familyId)));
      if (!who) continue;
      const ctx = await childContextOf(db, now, { ...reader, role: who.role }, studentId);
      const week = ctx && periodInstance(ctx.period, 'week', 0);
      if (!ctx || !week) continue;
      // the moment: 18:00 on the week's last day by the school's clock, the clock the week is cut by, and not after
      // that day (quiet hours are the reader's own)
      const local = localTime(now, ctx.timezone);
      if (local.date !== week.end || local.minutes < SUMMARY_AT) continue;
      // once per reader, family, child and week (a person in two families that both follow the child gets each
      // family's): waiting in the queue, or already in the inbox
      const eventKey = `summary:${reader.familyId}:${studentId}:${week.from}`;
      const [queuedBefore] = await db
        .select({ id: notificationQueue.id })
        .from(notificationQueue)
        .where(and(eq(notificationQueue.userId, reader.userId), eq(notificationQueue.eventKey, eventKey)));
      const [sentBefore] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.userId, reader.userId), eq(notifications.eventKey, `notify:${eventKey}`)));
      if (queuedBefore || sentBefore) continue;
      // a week with nothing in it is looked at again on the next tick: a mark read late that evening still counts
      const summary = await weekSummary(db, now, { ...reader, role: who.role, locale: who.locale }, studentId);
      if (!summary) continue;
      const inserted = await db
        .insert(notificationQueue)
        .values({
          userId: reader.userId,
          familyId: reader.familyId,
          studentId,
          ruleId: reader.ruleId,
          kind: 'summary',
          eventKey,
          severity: 'info',
          item: { text: summary.text, from: summary.from },
          dueAt: outOfQuiet(now, reader.timeZone, reader.quiet),
        })
        .onConflictDoNothing()
        .returning({ id: notificationQueue.id });
      queued += inserted.length;
    }
  }
  return queued;
}
