import { addDays, matchTags, MAX_HOMEWORK_DAYS, presetTags } from '@marksy/core';
import type { HomeworkSemantics, ISODate, MatchLesson, MatchTag, TagHitDraft } from '@marksy/core';
import { getProvider } from '@marksy/registry';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { Db as Pool } from '../db/client';
import { readRetention } from '../retention';
import type { Tx } from '../sync/upsert';
import {
  diaryAccounts,
  families,
  familyStudents,
  lessonOverrides,
  lessons,
  lessonTagHits,
  lessonTags,
  memberships,
  users,
} from '../db/schema';

// The family's tags in the timetable (docs/design.md 6.3): the presets a family starts with, and the hits that
// matching (packages/core/src/tags) materialises into lesson_tag_hits. A hit is recomputed, never patched: after a
// sync of the child, when a tag changes, when a lesson will not take place or is back, and when the child's link to the
// family changes. Recomputing is idempotent and sends nothing: tags never notify (notification rules do, M9).

/**
 * Hits due from this many days back are matched again: as long as retention keeps them, so every stored hit is what
 * matching says today and a mark's tags (matched on read, students/tags.ts) equal its lesson's hits.
 */
export const hitWindowDays = () => readRetention().tagHitsDays;

/** The database or a transaction of it: the seed and the jobs copy presets inside theirs */
type Db = Pool | Tx;

const isoDay = (d: Date): ISODate => d.toISOString().slice(0, 10) as ISODate;

/** The tag as matching reads it from its row */
export const matchTagOf = (t: typeof lessonTags.$inferSelect): MatchTag => ({
  id: t.id,
  keywords: t.keywords,
  fields: t.fields.filter((f): f is 'topic' | 'homework' => f === 'topic' || f === 'homework'),
  lessonTypes: t.lessonTypes,
  subjectNames: t.subjectNames,
  studentIds: t.studentIds,
  enabled: t.enabled,
});

/** The languages of a family's diaries (manifest contentLanguages), or the interface language when it has none */
async function contentLanguagesOf(db: Db, familyId: string, lang: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ providerId: diaryAccounts.providerId })
    .from(diaryAccounts)
    .where(eq(diaryAccounts.familyId, familyId));
  const langs = rows.flatMap((r) => getProvider(r.providerId)?.manifest.contentLanguages ?? []);
  return langs.length ? [...new Set(langs)] : [lang];
}

/**
 * Copies the presets into the family once (families.settings.tags_seeded): named in `lang`, looking for the stems of
 * `lang` and of the family's diaries. The flag is claimed first, so two callers never copy twice and tags the family
 * deleted never come back. Returns whether this call copied them.
 */
export async function seedFamilyTags(
  db: Db,
  familyId: string,
  opts: { lang: string; contentLanguages?: readonly string[]; createdBy?: string | null },
): Promise<boolean> {
  const claimed = await db
    .update(families)
    .set({ settings: sql`${families.settings} || '{"tags_seeded": true}'::jsonb` })
    .where(and(eq(families.id, familyId), sql`not (${families.settings} ? 'tags_seeded')`))
    .returning({ id: families.id });
  if (!claimed.length) return false;
  const content = opts.contentLanguages?.length
    ? opts.contentLanguages
    : await contentLanguagesOf(db, familyId, opts.lang);
  // a family that already has a preset (made before M6 by the demo seed, or by an older release) keeps its row and is
  // never given the same preset twice
  const had = new Set(
    (
      await db
        .select({ key: lessonTags.presetKey })
        .from(lessonTags)
        .where(and(eq(lessonTags.familyId, familyId), isNotNull(lessonTags.presetKey)))
    ).map((r) => r.key),
  );
  const presets = presetTags(opts.lang, content).filter((p) => !had.has(p.presetKey));
  if (!presets.length) return true;
  await db.insert(lessonTags).values(
    presets.map((p) => ({
      familyId,
      createdBy: opts.createdBy ?? null,
      name: p.name,
      icon: p.icon,
      tone: p.tone,
      keywords: p.keywords,
      fields: p.fields,
      lessonTypes: p.lessonTypes,
      prepDays: p.prepDays,
      enabled: p.enabled,
      presetKey: p.presetKey,
    })),
  );
  return true;
}

/** The interface language a family's presets are named in when nobody connected through the app: its first admin's */
export async function familyLanguage(db: Db, familyId: string): Promise<string> {
  const [admin] = await db
    .select({ locale: users.locale })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.familyId, familyId), eq(memberships.role, 'admin')))
    .orderBy(memberships.createdAt)
    .limit(1);
  return admin?.locale ?? 'en';
}

/** A child's lessons as matching reads them, from `from` on (removed lessons are not in the timetable) */
export async function lessonsForMatching(db: Db, studentId: string, from: ISODate, to?: ISODate) {
  const rows = await db
    .select({ lesson: lessons, override: lessonOverrides.cancelled })
    .from(lessons)
    .leftJoin(
      lessonOverrides,
      and(eq(lessonOverrides.lessonId, lessons.id), eq(lessonOverrides.studentId, lessons.studentId)),
    )
    .where(
      and(
        eq(lessons.studentId, studentId),
        gte(lessons.date, from),
        to ? lte(lessons.date, to) : undefined,
        isNull(lessons.removedAt),
      ),
    );
  return rows.map(({ lesson: l, override }): MatchLesson => ({
    id: l.id,
    date: l.date,
    number: l.slot,
    startTime: l.startTime,
    subjectKey: l.subjectId,
    subjectName: l.subjectName,
    topic: l.topic,
    homework: l.homework,
    homeworkDueDate: l.homeworkDueDate,
    lessonType: l.lessonType,
    takesPlace: !l.cancelled && override !== true,
  }));
}

/** How the child's diary shows homework: the manifest of the provider of their latest lesson */
export async function semanticsOf(db: Db, studentId: string): Promise<HomeworkSemantics> {
  const [latest] = await db
    .select({ providerId: lessons.providerId })
    .from(lessons)
    .where(eq(lessons.studentId, studentId))
    .orderBy(desc(lessons.date))
    .limit(1);
  return (latest && getProvider(latest.providerId)?.manifest.homeworkSemantics) || 'assigned-at-lesson';
}

/**
 * Where these tags land in a child's lessons from `from` to `to`, without storing anything: the live check of the
 * tag editor, the tags of marks over any period and, stored, the hits (recomputeTagHits): one matching for all of
 * them. Homework set up to MAX_HOMEWORK_DAYS before `from` is read too, so the window never changes a hit.
 */
export async function liveHits(
  db: Db,
  studentId: string,
  tags: readonly MatchTag[],
  range: { from: ISODate; to?: ISODate },
): Promise<TagHitDraft[]> {
  if (!tags.length) return [];
  const lessonsIn = await lessonsForMatching(db, studentId, addDays(range.from, -MAX_HOMEWORK_DAYS), range.to);
  const hits = matchTags(tags, lessonsIn, studentId, await semanticsOf(db, studentId));
  return hits.filter((h) => h.dueDate >= range.from && (!range.to || h.dueDate <= range.to));
}

/**
 * A family's link to the child went (design.md 7.1): the child leaves the family's tags, and a tag that was for that
 * child alone (their own, or a parent's for them) goes with them.
 */
export async function forgetChildTags(db: Db, familyId: string, studentId: string): Promise<void> {
  await db
    .update(lessonTags)
    .set({ studentIds: sql`array_remove(${lessonTags.studentIds}, ${studentId}::uuid)` })
    .where(and(eq(lessonTags.familyId, familyId), sql`${studentId}::uuid = any(${lessonTags.studentIds})`));
  await db
    .delete(lessonTags)
    .where(and(eq(lessonTags.familyId, familyId), sql`cardinality(${lessonTags.studentIds}) = 0`));
}

/**
 * Recomputes one family's hits for one child from hitWindowDays() ago on: the family's tags against the child's
 * lessons while the family follows the child (an active link); otherwise every hit of the family for the child is
 * deleted. Hits that no longer match get removed_at; a hit that matches again is the same row, back.
 */
export async function recomputeTagHits(
  db: Db,
  familyId: string,
  studentId: string,
  now = new Date(),
  /** a sync found the lessons: a new hit waits for the rules' "when it first appears" (notified_at null) */
  opts: { fresh?: boolean } = {},
): Promise<{ hits: number; removed: number }> {
  const from = addDays(isoDay(now), -hitWindowDays());
  const [link] = await db
    .select({ status: familyStudents.status })
    .from(familyStudents)
    .where(and(eq(familyStudents.familyId, familyId), eq(familyStudents.studentId, studentId)));
  // a family that no longer follows the child keeps none of its hits, older ones included: the rows go with the diary
  // text in their snippets
  if (link?.status !== 'active') {
    const gone = await db
      .delete(lessonTagHits)
      .where(and(eq(lessonTagHits.familyId, familyId), eq(lessonTagHits.studentId, studentId)))
      .returning({ id: lessonTagHits.id });
    return { hits: 0, removed: gone.length };
  }
  const tags = (await db.select().from(lessonTags).where(eq(lessonTags.familyId, familyId))).map(matchTagOf);
  const wanted = await liveHits(db, studentId, tags, { from });
  const existing = await db
    .select({ id: lessonTagHits.id, tagId: lessonTagHits.tagId, dueLessonId: lessonTagHits.dueLessonId })
    .from(lessonTagHits)
    .where(
      and(
        eq(lessonTagHits.familyId, familyId),
        eq(lessonTagHits.studentId, studentId),
        gte(lessonTagHits.dueDate, from),
        isNull(lessonTagHits.removedAt),
      ),
    );
  const keys = new Set(wanted.map((h) => `${h.tagId}|${h.dueLessonId}`));
  const gone = existing.filter((e) => !keys.has(`${e.tagId}|${e.dueLessonId}`)).map((e) => e.id);
  if (gone.length) await db.update(lessonTagHits).set({ removedAt: now }).where(inArray(lessonTagHits.id, gone));
  for (const h of wanted) {
    const values = {
      familyId,
      studentId,
      tagId: h.tagId,
      dueLessonId: h.dueLessonId,
      dueDate: h.dueDate,
      sourceLessonId: h.sourceLessonId,
      field: h.field,
      snippet: h.snippet,
      removedAt: null,
    };
    // a hit that comes back keeps whether the rules saw it; only a new one from a sync is unseen
    await db
      .insert(lessonTagHits)
      .values({ ...values, ...(opts.fresh && { notifiedAt: null }) })
      .onConflictDoUpdate({ target: [lessonTagHits.tagId, lessonTagHits.dueLessonId], set: values });
  }
  return { hits: wanted.length, removed: gone.length };
}

/**
 * Recomputes a child's hits in every family that follows the child or still has hits for them (a link that went):
 * after a sync of the child, a lesson that will not take place or is back, and a change of the child's links.
 */
export async function recomputeStudentTags(
  db: Db,
  studentId: string,
  now = new Date(),
  opts: { fresh?: boolean } = {},
): Promise<void> {
  const linked = await db
    .select({ familyId: familyStudents.familyId })
    .from(familyStudents)
    .where(eq(familyStudents.studentId, studentId));
  const withHits = await db
    .selectDistinct({ familyId: lessonTagHits.familyId })
    .from(lessonTagHits)
    .where(and(eq(lessonTagHits.studentId, studentId), isNull(lessonTagHits.removedAt)));
  for (const familyId of new Set([...linked, ...withHits].map((r) => r.familyId)))
    await recomputeTagHits(db, familyId, studentId, now, opts);
}

/** Recomputes a family's hits for every child linked to it: after one of its tags changed */
export async function recomputeFamilyTags(db: Db, familyId: string, now = new Date()): Promise<void> {
  const linked = await db
    .select({ studentId: familyStudents.studentId })
    .from(familyStudents)
    .where(eq(familyStudents.familyId, familyId));
  for (const { studentId } of linked) await recomputeTagHits(db, familyId, studentId, now);
}
