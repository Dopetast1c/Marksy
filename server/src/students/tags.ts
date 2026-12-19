import type { DateRange, ISODate } from '@marksy/core';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { familyStudents, lessons, lessonTagHits, lessonTags, memberships } from '../db/schema';
import { liveHits, matchTagOf } from '../family/tags';
import type { ChildContext } from './context';

// The family's tags on lessons (docs/design.md 6.3): the tag note on the lesson a hit is due at, "Set: …"
// (lesson.taggedHomework) on the one it was set at, and "Worth a look" (subject.attention) in Timetable
// (screen.schedule) for the selected day or week.

export interface TagRef {
  id: string;
  name: string;
  icon: string | null;
  tone: 'normal' | 'important';
  /** the preset it started as; "test" is the test tag, what every "is this a test" asks (CLAUDE.md) */
  presetKey: string | null;
}

export interface TagHit {
  tag: TagRef;
  dueLessonId: string;
  dueDate: string;
  sourceLessonId: string | null;
  sourceDate: string | null;
  field: 'topic' | 'homework' | 'type';
  snippet: string | null;
}

/**
 * Whose tags show on the child's lessons: the current family's, and for a student who is a member of several families
 * that follow them, each of those families' (they are about the student's own lessons). An adult sees only the current
 * family's tags (D54): another household's tags never reach them.
 */
export async function tagFamilies(db: Db, ctx: ChildContext): Promise<string[]> {
  if (ctx.role !== 'student') return [ctx.familyId];
  const rows = await db
    .select({ familyId: memberships.familyId })
    .from(memberships)
    .innerJoin(
      familyStudents,
      and(eq(familyStudents.familyId, memberships.familyId), eq(familyStudents.studentId, ctx.student.id)),
    )
    .where(
      and(eq(memberships.userId, ctx.userId), eq(memberships.role, 'student'), eq(familyStudents.status, 'active')),
    );
  return [...new Set([ctx.familyId, ...rows.map((r) => r.familyId)])];
}

/** Whether a mark (by its lesson) passes the mark filter (MarkFilter, 5.3) */
export type MarkPass = (m: { lessonId: string | null }) => boolean;

/**
 * The family's tags on each of a child's lessons, by lesson id, computed from the lessons themselves: stored hits are
 * kept 30 days after their lesson (retention), while the mark filter spans whole periods. Only the family's enabled
 * tags that apply to this child.
 */
export async function lessonTagsIn(
  db: Db,
  ctx: ChildContext,
  range: { from: string; to: string } = { from: '2000-01-01', to: ctx.today },
): Promise<Map<string, string[]>> {
  const tags = (
    await db
      .select()
      .from(lessonTags)
      .where(and(inArray(lessonTags.familyId, await tagFamilies(db, ctx)), eq(lessonTags.enabled, true)))
  )
    .filter((t) => t.studentIds === null || t.studentIds.includes(ctx.student.id))
    .map(matchTagOf);
  const byLesson = new Map<string, string[]>();
  if (!tags.length) return byLesson;
  for (const h of await liveHits(db, ctx.student.id, tags, range as { from: ISODate; to: ISODate }))
    byLesson.set(h.dueLessonId, [...(byLesson.get(h.dueLessonId) ?? []), h.tagId]);
  return byLesson;
}

/** A mark passes when its lesson carries any (or all) of the tags asked for */
export const tagsPass = (has: readonly string[] | undefined, wanted: readonly string[], mode: 'any' | 'all') =>
  mode === 'all' ? wanted.every((t) => has?.includes(t)) : wanted.some((t) => has?.includes(t));

/**
 * The mark filter of Marks, Subjects and the subject screen (D27, D56): no marks at all for "Comments" (comments only),
 * with tags the marks whose lesson carries them, otherwise every mark.
 */
export async function markPassOf(
  db: Db,
  ctx: ChildContext,
  q: { tags?: string[] | undefined; tagMode?: 'any' | 'all'; comments: 'all' | 'only' | 'none' },
): Promise<MarkPass> {
  if (q.comments === 'only') return () => false;
  if (!q.tags?.length) return () => true;
  const wanted = q.tags;
  const byLesson = await lessonTagsIn(db, ctx);
  return (m) => !!m.lessonId && tagsPass(byLesson.get(m.lessonId), wanted, q.tagMode ?? 'any');
}

/**
 * The family's tag hits touching a range: due at a lesson of the range, or set at one (for "Set: …", lesson.taggedHomework). Materialised at
 * and recomputed (family/tags.ts). Only the current family's tags (D54: tags are a household's), and for a student
 * those of each family of theirs (tagFamilies).
 */
export async function tagHitsIn(db: Db, ctx: ChildContext, range: DateRange, lessonIds: readonly string[]) {
  const families = await tagFamilies(db, ctx);
  const rows = await db
    .select({ hit: lessonTagHits, tag: lessonTags })
    .from(lessonTagHits)
    .innerJoin(lessonTags, eq(lessonTags.id, lessonTagHits.tagId))
    .where(
      and(
        inArray(lessonTagHits.familyId, families),
        // the tag too: a hit can never show another household's tag by name
        eq(lessonTags.familyId, lessonTagHits.familyId),
        eq(lessonTagHits.studentId, ctx.student.id),
        eq(lessonTags.enabled, true),
        isNull(lessonTagHits.removedAt),
      ),
    );
  const touching = rows.filter(
    (r) =>
      (r.hit.dueDate >= range.from && r.hit.dueDate <= range.to) ||
      (r.hit.sourceLessonId && lessonIds.includes(r.hit.sourceLessonId)),
  );
  const sourceIds = [...new Set(touching.map((r) => r.hit.sourceLessonId).filter((x): x is string => !!x))];
  const sources = sourceIds.length
    ? await db.select({ id: lessons.id, date: lessons.date }).from(lessons).where(inArray(lessons.id, sourceIds))
    : [];
  return touching.map(({ hit, tag }): TagHit => ({
    tag: { id: tag.id, name: tag.name, icon: tag.icon, tone: tag.tone, presetKey: tag.presetKey },
    dueLessonId: hit.dueLessonId,
    dueDate: hit.dueDate,
    sourceLessonId: hit.sourceLessonId,
    sourceDate: sources.find((s) => s.id === hit.sourceLessonId)?.date ?? null,
    field: hit.field,
    snippet: hit.snippet,
  }));
}
