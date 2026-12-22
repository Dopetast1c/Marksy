import { addDays } from '@marksy/core';
import type { DateRange, ISODate } from '@marksy/core';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { familyStudents, lessons, lessonTagHits, lessonTags, memberships, userStudentAccess } from '../db/schema';
import { hitWindowDays, liveHits, matchTagOf } from '../family/tags';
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

type TagRow = typeof lessonTags.$inferSelect;

/**
 * Whose tags show on the child's lessons: the current family's, and for a student who is a member of several families
 * that follow them, each of those families' (they are about the student's own lessons). An adult sees only the current
 * family's tags (D54): another household's tags never reach them. The current family first, the others in a fixed
 * order.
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
    // and the student sees this child there too (design.md 7.6)
    .innerJoin(
      userStudentAccess,
      and(
        eq(userStudentAccess.userId, memberships.userId),
        eq(userStudentAccess.familyId, memberships.familyId),
        eq(userStudentAccess.studentId, ctx.student.id),
      ),
    )
    .where(
      and(eq(memberships.userId, ctx.userId), eq(memberships.role, 'student'), eq(familyStudents.status, 'active')),
    );
  const others = rows.map((r) => r.familyId).filter((f) => f !== ctx.familyId);
  return [ctx.familyId, ...[...new Set(others)].sort()];
}

/** A tag as the child's lessons show it: for a student in several families, the same tag of each is one */
export interface ShownTag extends TagRef {
  /** the stricter of the merged tags': the larger, the day before (1) standing for none; null when none has any */
  prepDays: number | null;
}

export interface ShownTags {
  /** what the child's lessons show, in the families' order */
  list: ShownTag[];
  /** the shown tag each family tag is part of */
  of: Map<string, ShownTag>;
  /** the family tags themselves, for matching */
  rows: TagRow[];
}

/** The same tag in two families: the same preset, or for a tag of the family's own the same name */
const sameTag = (t: TagRow) => (t.presetKey ? `preset:${t.presetKey}` : `name:${t.name.trim().toLocaleLowerCase()}`);

const stricterPrep = (a: number | null, b: number | null) =>
  a === null && b === null ? null : Math.max(a ?? 1, b ?? 1);

/**
 * The enabled tags on the child's lessons, of every family in tagFamilies, that apply to this child. For a student in
 * several families the same tag of each (sameTag) is merged into one under the current family's (or the first
 * family's) id, name and icon, with the stricter settings: important wins, the larger prep days. Tags of one family
 * never merge with each other, and an adult has one family, so this changes only a student's view.
 */
export async function shownTags(db: Db, ctx: ChildContext): Promise<ShownTags> {
  const families = await tagFamilies(db, ctx);
  const rows = (
    await db
      .select()
      .from(lessonTags)
      .where(and(inArray(lessonTags.familyId, families), eq(lessonTags.enabled, true)))
      .orderBy(asc(lessonTags.createdAt), asc(lessonTags.id))
  )
    .filter((t) => t.studentIds === null || t.studentIds.includes(ctx.student.id))
    .sort((a, b) => families.indexOf(a.familyId) - families.indexOf(b.familyId));
  const groups: { key: string; families: Set<string>; tag: ShownTag }[] = [];
  const of = new Map<string, ShownTag>();
  for (const t of rows) {
    const key = sameTag(t);
    const into = groups.find((g) => g.key === key && !g.families.has(t.familyId));
    if (into) {
      into.families.add(t.familyId);
      if (t.tone === 'important') into.tag.tone = 'important';
      into.tag.prepDays = stricterPrep(into.tag.prepDays, t.prepDays);
      of.set(t.id, into.tag);
      continue;
    }
    const tag: ShownTag = {
      id: t.id,
      name: t.name,
      icon: t.icon,
      tone: t.tone,
      presetKey: t.presetKey,
      prepDays: t.prepDays,
    };
    groups.push({ key, families: new Set([t.familyId]), tag });
    of.set(t.id, tag);
  }
  return { list: groups.map((g) => g.tag), of, rows };
}

/** The shown tags' ids for these (a shown tag's own id, or any family tag merged into it) */
export const shownIds = (shown: ShownTags, ids: readonly string[]) => [
  ...new Set(ids.map((id) => shown.of.get(id)?.id).filter((x): x is string => !!x)),
];

/**
 * Hits merged as shown: each hit under its shown tag, one per shown tag and due lesson (the current family's when
 * both families have one); hits of tags not shown (switched off, not for this child) are left out.
 */
export function mergeHits<H extends { tagId: string; dueLessonId: string }>(shown: ShownTags, hits: readonly H[]) {
  const out = new Map<string, H & { shown: ShownTag }>();
  for (const h of hits) {
    const tag = shown.of.get(h.tagId);
    if (!tag) continue;
    const key = `${tag.id}|${h.dueLessonId}`;
    const was = out.get(key);
    if (!was || (h.tagId === tag.id && was.tagId !== tag.id)) out.set(key, { ...h, shown: tag });
  }
  return [...out.values()];
}

export const refOfShown = ({ id, name, icon, tone, presetKey }: ShownTag): TagRef => ({
  id,
  name,
  icon,
  tone,
  presetKey,
});

/** Whether a mark (by its lesson) passes the mark filter (MarkFilter, 5.3) */
export type MarkPass = (m: { lessonId: string | null }) => boolean;

/**
 * The tags shown on each of a child's lessons, by lesson id, matched from the lessons themselves by the same matching
 * that stores the hits (liveHits): stored hits are kept 30 days after their lesson, while the mark filter spans whole
 * periods. Inside that window a lesson's tags here equal its stored hits.
 */
export async function lessonTagsIn(
  db: Db,
  ctx: ChildContext,
  range: { from: string; to: string } = { from: '2000-01-01', to: ctx.today },
  shown?: ShownTags,
): Promise<{ byLesson: Map<string, string[]>; shown: ShownTags }> {
  const s = shown ?? (await shownTags(db, ctx));
  const byLesson = new Map<string, string[]>();
  if (!s.rows.length) return { byLesson, shown: s };
  const hits = await liveHits(db, ctx.student.id, s.rows.map(matchTagOf), range as { from: ISODate; to: ISODate });
  for (const h of mergeHits(s, hits)) byLesson.set(h.dueLessonId, [...(byLesson.get(h.dueLessonId) ?? []), h.shown.id]);
  return { byLesson, shown: s };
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
  const { byLesson, shown } = await lessonTagsIn(db, ctx);
  const pass = tagFilter(shown, q.tags, q.tagMode ?? 'any');
  return (m) => !!m.lessonId && pass(byLesson.get(m.lessonId));
}

/** Whether a lesson's shown tags pass the tags asked for; a tag the child's lessons do not show is on no lesson */
export function tagFilter(shown: ShownTags, asked: readonly string[], mode: 'any' | 'all') {
  const wanted = shownIds(shown, asked);
  const unknown = asked.some((id) => !shown.of.has(id));
  if (!wanted.length || (mode === 'all' && unknown)) return () => false;
  return (has: readonly string[] | undefined) => tagsPass(has, wanted, mode);
}

/**
 * The tag hits touching a range: due at a lesson of the range, or set at one (for "Set: …", lesson.taggedHomework).
 * Materialised and recomputed (family/tags.ts) as far back as retention keeps them, matched on read before that. Only the current family's tags (D54: tags are a household's), and for
 * a student those of each family of theirs, merged (shownTags).
 */
export async function tagHitsIn(db: Db, ctx: ChildContext, range: DateRange, lessonIds: readonly string[]) {
  const shown = await shownTags(db, ctx);
  if (!shown.rows.length) return [];
  const families = await tagFamilies(db, ctx);
  const rows = await db
    .select({ hit: lessonTagHits })
    .from(lessonTagHits)
    .innerJoin(lessonTags, eq(lessonTags.id, lessonTagHits.tagId))
    .where(
      and(
        inArray(lessonTagHits.familyId, families),
        // the tag too: a hit can never show another household's tag by name
        eq(lessonTags.familyId, lessonTagHits.familyId),
        eq(lessonTagHits.studentId, ctx.student.id),
        isNull(lessonTagHits.removedAt),
      ),
    );
  const stored = rows
    .map(({ hit: h }) => ({
      tagId: h.tagId,
      dueLessonId: h.dueLessonId,
      dueDate: h.dueDate,
      sourceLessonId: h.sourceLessonId,
      field: h.field,
      snippet: h.snippet,
    }))
    .filter(
      (h) =>
        (h.dueDate >= range.from && h.dueDate <= range.to) ||
        (h.sourceLessonId && lessonIds.includes(h.sourceLessonId)),
    );
  // stored hits reach back only as far as retention keeps them; a passed lesson keeps its tags (5.5), so older days
  // are matched on read, as the tags of marks are (lessonTagsIn)
  const kept = addDays(ctx.today as ISODate, -hitWindowDays());
  const older =
    range.from < kept
      ? await liveHits(db, ctx.student.id, shown.rows.map(matchTagOf), {
          from: range.from as ISODate,
          to: (range.to < kept ? range.to : addDays(kept, -1)) as ISODate,
        })
      : [];
  const touching = mergeHits(shown, [...stored, ...older]);
  const sourceIds = [...new Set(touching.map((h) => h.sourceLessonId).filter((x): x is string => !!x))];
  const sources = sourceIds.length
    ? await db.select({ id: lessons.id, date: lessons.date }).from(lessons).where(inArray(lessons.id, sourceIds))
    : [];
  return touching.map((hit): TagHit => ({
    tag: refOfShown(hit.shown),
    dueLessonId: hit.dueLessonId,
    dueDate: hit.dueDate,
    sourceLessonId: hit.sourceLessonId,
    sourceDate: sources.find((s) => s.id === hit.sourceLessonId)?.date ?? null,
    field: hit.field,
    snippet: hit.snippet,
  }));
}
