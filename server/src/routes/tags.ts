import { addDays, PRESET_KEYS, TAG_ICONS, TAG_LESSON_TYPES } from '@marksy/core';
import type { ISODate } from '@marksy/core';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { lessons, lessonTags, memberships } from '../db/schema';
import { everyLinkedChild, seenBy } from '../family/access';
import { liveHits, recomputeFamilyTags } from '../family/tags';
import { memberOf } from '../http/context';
import type { AppDeps } from '../http/context';
import { HttpError } from '../http/errors';
import { route } from '../http/route';
import { loadChild, periodQuery, resolvePeriod } from '../students/context';
import { marksIn } from '../students/data';
import { tagsAhead } from '../students/events';
import { lessonTagsIn, shownTags } from '../students/tags';

// The family's tags (docs/design.md 6.3): Tags (tags.title) in More and the tag editor with its live check. Parents
// and the admin edit the family's tags; a parent kept from a child neither sees nor names that child (a tag for that
// child alone answers 404, and the child's id never leaves the server). A student sees the tags that apply to them and
// may add one for themselves, which belongs to this family and applies to them only; they edit and delete only their
// own. Every change recomputes the family's hits; tags never notify.

const id = z.string().uuid();
const word = z.string().trim().min(1).max(40);

const tagIn = z
  .object({
    name: word,
    icon: z.enum(TAG_ICONS).nullable().default(null),
    tone: z.enum(['normal', 'important']).default('normal'),
    /** stems, case-insensitive substrings of the topic or homework */
    keywords: z.array(word).max(20).default([]),
    fields: z
      .array(z.enum(['topic', 'homework']))
      .min(1)
      .max(2),
    /** the diary's lesson types that carry the tag too, where the provider has lessonTypes; null: none */
    lessonTypes: z.array(z.enum(TAG_LESSON_TYPES)).max(2).nullable().default(null),
    /** subject names as the diary sends them; empty: every subject */
    subjectNames: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    /** the children it applies to; null: every child of the family */
    studentIds: z.array(id).min(1).max(20).nullable().default(null),
    /** days ahead the hit shows in Attention (attention.title); null: the day before */
    prepDays: z.number().int().min(1).max(14).nullable().default(null),
    enabled: z.boolean().default(true),
  })
  .refine((t) => t.keywords.length > 0 || (t.lessonTypes?.length ?? 0) > 0, {
    message: 'a tag needs a word to look for or a lesson type',
    path: ['keywords'],
  });

const tagOut = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string().nullable(),
  tone: z.enum(['normal', 'important']),
  keywords: z.array(z.string()),
  fields: z.array(z.string()),
  lessonTypes: z.array(z.string()).nullable(),
  subjectNames: z.array(z.string()),
  /** the children it applies to that you see; null: every child */
  studentIds: z.array(z.string()).nullable(),
  prepDays: z.number().nullable(),
  enabled: z.boolean(),
  /** the preset it started as (poem, test, essay, bring, project); "test" is what every "is this a test" asks */
  presetKey: z.string().nullable(),
  /** you may change or delete it */
  editable: z.boolean(),
});

const tagRef = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string().nullable(),
  tone: z.enum(['normal', 'important']),
  presetKey: z.string().nullable(),
});

const hitOut = z.object({
  tag: tagRef,
  lessonId: z.string(),
  date: z.string(),
  /** the lesson's number in the day */
  number: z.number().nullable(),
  startTime: z.string().nullable(),
  subjectId: z.string(),
  subjectName: z.string(),
  field: z.enum(['topic', 'homework', 'type']),
  /** the diary's text that matched, cut at 70 characters */
  snippet: z.string().nullable(),
  /** for a homework hit, the day the homework was set */
  sourceDate: z.string().nullable(),
});

const draftIn = z.object({
  keywords: z.array(word).max(20).default([]),
  fields: z
    .array(z.enum(['topic', 'homework']))
    .min(1)
    .max(2),
  lessonTypes: z.array(z.enum(TAG_LESSON_TYPES)).max(2).nullable().default(null),
  subjectNames: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
});

/** How far ahead Tags (tags.title) and the live check look: two weeks (design.md 6.3, the prototype) */
export const TAG_DAYS = 14;
/** At most this many tags in a family, and this many of them a student's own: every change rematches all of them */
export const MAX_FAMILY_TAGS = 100;
export const MAX_OWN_TAGS = 20;

type TagRow = typeof lessonTags.$inferSelect;
type Member = { familyId: string; userId: string; role: 'admin' | 'parent' | 'student' };
type Seen = Set<string> | null;

const sees = (seen: Seen, ids: readonly string[]) => seen === null || ids.some((s) => seen.has(s));
const visible = (t: TagRow, seen: Seen) => t.studentIds === null || sees(seen, t.studentIds);
const editable = (t: TagRow, m: Member, seen: Seen) =>
  m.role === 'student'
    ? t.createdBy === m.userId && t.studentIds !== null && t.studentIds.every((s) => seen === null || seen.has(s))
    : visible(t, seen);

const out = (t: TagRow, m: Member, seen: Seen): z.infer<typeof tagOut> => ({
  id: t.id,
  name: t.name,
  icon: t.icon,
  tone: t.tone,
  keywords: t.keywords,
  fields: t.fields,
  lessonTypes: t.lessonTypes,
  subjectNames: t.subjectNames,
  studentIds: t.studentIds && (seen === null ? t.studentIds : t.studentIds.filter((s) => seen.has(s))),
  prepDays: t.prepDays,
  enabled: t.enabled,
  presetKey: t.presetKey,
  editable: editable(t, m, seen),
});

/** The presets in their own order, then the family's tags as they were added */
const presetsFirst = <T extends { presetKey: string | null }>(tags: readonly T[]): T[] => {
  const rank = (t: T) => {
    const i = (PRESET_KEYS as readonly (string | null)[]).indexOf(t.presetKey);
    return i < 0 ? PRESET_KEYS.length : i;
  };
  return tags
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map(({ t }) => t);
};

/** Unique keywords, the first spelling kept */
const uniqueWords = (words: readonly string[]) => {
  const seen = new Set<string>();
  return words.filter((w) => {
    const k = w.toLocaleLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

export function tagRoutes(deps: AppDeps): Router {
  const r = Router();
  const { db } = deps;
  const now = () => deps.now?.() ?? new Date();

  /** The children a tag may name: a student only themselves, a parent those they see, the admin any linked child */
  async function checkStudents(m: Member, seen: Seen, ids: string[] | null, kept: string[] = []) {
    if (m.role === 'student') {
      if (!ids || ids.length !== 1 || !sees(seen, ids))
        throw new HttpError(403, 'forbidden', 'A tag of your own applies to you only');
      return ids;
    }
    // every child: the kept ones included, as before
    if (ids === null) return null;
    const linked = new Set(await everyLinkedChild(db, m.familyId));
    for (const s of ids)
      if (!linked.has(s) || (seen !== null && !seen.has(s))) throw new HttpError(404, 'not_found', 'No such child');
    // the children kept from this parent stay on the tag as they were
    return [...new Set([...ids, ...kept])];
  }

  /** Whether a student of this family wrote the tag: then it is that student's own */
  async function writtenByStudent(familyId: string, t: TagRow) {
    if (!t.createdBy || t.studentIds === null) return false;
    const [row] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.familyId, familyId), eq(memberships.userId, t.createdBy)));
    return row?.role === 'student';
  }

  async function tagOf(m: Member, seen: Seen, tagId: string) {
    const [t] = await db
      .select()
      .from(lessonTags)
      .where(and(eq(lessonTags.id, tagId), eq(lessonTags.familyId, m.familyId)));
    if (!t || !visible(t, seen)) throw new HttpError(404, 'not_found', 'No such tag');
    if (!editable(t, m, seen)) throw new HttpError(403, 'forbidden', 'Only its author or a parent may change this tag');
    return t;
  }

  route(
    r,
    {
      method: 'get',
      path: '/api/tags',
      summary: 'Tags (tags.title): the family’s tags you see, presets first',
      tags: ['tags'],
      access: 'member',
      response: z.object({ tags: z.array(tagOut) }),
    },
    async (req) => {
      const m = memberOf(req);
      const seen = await seenBy(db, m);
      const rows = await db
        .select()
        .from(lessonTags)
        .where(eq(lessonTags.familyId, m.familyId))
        .orderBy(asc(lessonTags.createdAt), asc(lessonTags.id));
      return { tags: presetsFirst(rows.filter((t) => visible(t, seen))).map((t) => out(t, m, seen)) };
    },
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/tags',
      summary: 'Add a tag: parents for the family, a student for themselves; the family’s hits are recomputed',
      tags: ['tags'],
      access: 'member',
      body: tagIn,
      status: 201,
      response: tagOut,
      errors: {
        403: 'A student names someone else',
        404: 'A child you do not see',
        409: 'The family (or the student) has as many tags as allowed',
      },
    },
    async (req, { body }) => {
      const m = memberOf(req);
      const seen = await seenBy(db, m);
      const studentIds = await checkStudents(m, seen, body.studentIds);
      const [all] = await db.select({ n: count() }).from(lessonTags).where(eq(lessonTags.familyId, m.familyId));
      const [own] = await db
        .select({ n: count() })
        .from(lessonTags)
        .where(and(eq(lessonTags.familyId, m.familyId), eq(lessonTags.createdBy, m.userId)));
      if (all!.n >= MAX_FAMILY_TAGS || (m.role === 'student' && own!.n >= MAX_OWN_TAGS))
        throw new HttpError(409, 'too_many_tags', 'There are as many tags as allowed');
      const [t] = await db
        .insert(lessonTags)
        .values({
          ...body,
          keywords: uniqueWords(body.keywords),
          studentIds,
          familyId: m.familyId,
          createdBy: m.userId,
        })
        .returning();
      await recomputeFamilyTags(db, m.familyId, now());
      return out(t!, m, seen);
    },
  );

  route(
    r,
    {
      method: 'put',
      path: '/api/tags/:tagId',
      summary: 'Change a tag (all of it); a renamed preset keeps its preset key; the family’s hits are recomputed',
      tags: ['tags'],
      access: 'member',
      params: z.object({ tagId: id }),
      body: tagIn,
      response: tagOut,
      errors: { 403: 'Not yours to change', 404: 'No such tag, or a child you do not see' },
    },
    async (req, { params, body }) => {
      const m = memberOf(req);
      const seen = await seenBy(db, m);
      const had = await tagOf(m, seen, params.tagId);
      const kept = seen === null ? [] : (had.studentIds ?? []).filter((s) => !seen.has(s));
      // a student's own tag stays theirs alone (design.md 6.3): a parent may change the rest of it, never whom it is for
      const studentIds =
        m.role !== 'student' && (await writtenByStudent(m.familyId, had))
          ? had.studentIds
          : await checkStudents(m, seen, body.studentIds, kept);
      const [t] = await db
        .update(lessonTags)
        .set({ ...body, keywords: uniqueWords(body.keywords), studentIds, updatedAt: now() })
        .where(eq(lessonTags.id, had.id))
        .returning();
      await recomputeFamilyTags(db, m.familyId, now());
      return out(t!, m, seen);
    },
  );

  route(
    r,
    {
      method: 'delete',
      path: '/api/tags/:tagId',
      summary: 'Delete a tag and its hits; a deleted preset never comes back (deleting "test" leaves nothing a test)',
      tags: ['tags'],
      access: 'member',
      params: z.object({ tagId: id }),
      status: 204,
      response: null,
      errors: { 403: 'Not yours to delete', 404: 'No such tag' },
    },
    async (req, { params }) => {
      const m = memberOf(req);
      const seen = await seenBy(db, m);
      const t = await tagOf(m, seen, params.tagId);
      await db.delete(lessonTags).where(eq(lessonTags.id, t.id));
    },
  );

  /** The hits of a child's lessons ahead with each lesson's place in the day */
  async function withLessons<H extends { dueLessonId: string; field: 'topic' | 'homework' | 'type' }>(
    hits: (H & { tag: z.infer<typeof tagRef>; snippet: string | null; sourceLessonId: string | null })[],
  ) {
    const ids = [...new Set(hits.flatMap((h) => [h.dueLessonId, h.sourceLessonId ?? h.dueLessonId]))];
    const rows = ids.length ? await db.select().from(lessons).where(inArray(lessons.id, ids)) : [];
    const byId = new Map(rows.map((l) => [l.id, l]));
    return hits
      .flatMap((h) => {
        const l = byId.get(h.dueLessonId);
        if (!l) return [];
        return [
          {
            tag: h.tag,
            lessonId: l.id,
            date: l.date,
            number: l.slot,
            startTime: l.startTime,
            subjectId: l.subjectId,
            subjectName: l.subjectName,
            field: h.field,
            snippet: h.snippet,
            sourceDate: (h.sourceLessonId && byId.get(h.sourceLessonId)?.date) || null,
          },
        ];
      })
      .sort((a, b) => a.date.localeCompare(b.date) || (a.number ?? 0) - (b.number ?? 0));
  }

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/tag-hits',
      summary:
        '"In the timetable now" (tags.now): the family’s tag hits on the child’s lessons from today on, two weeks by default',
      tags: ['tags'],
      access: 'member',
      params: z.object({ id }),
      query: z.object({ days: z.coerce.number().int().min(1).max(31).default(TAG_DAYS) }),
      response: z.object({ hits: z.array(hitOut) }),
      errors: { 404: 'No such child' },
    },
    async (req, { params, query }) => {
      const ctx = await loadChild(deps, req, params.id);
      const ahead = await tagsAhead(db, ctx, query.days);
      return {
        hits: ahead.map((h) => ({
          tag: h.tag,
          lessonId: h.lessonId,
          date: h.date,
          number: h.slot,
          startTime: h.startTime,
          subjectId: h.subjectId,
          subjectName: h.subjectName,
          field: h.field,
          snippet: h.snippet,
          sourceDate: h.sourceDate,
        })),
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/tags',
      summary:
        'The tags the child’s lessons show, for the mark filter (filter.tags): enabled, for this child; a student’s families’ same tags as one',
      tags: ['tags'],
      access: 'member',
      params: z.object({ id }),
      response: z.object({ tags: z.array(tagRef.extend({ prepDays: z.number().nullable() })) }),
      errors: { 404: 'No such child' },
    },
    async (req, { params }) => {
      const ctx = await loadChild(deps, req, params.id);
      return { tags: presetsFirst((await shownTags(db, ctx)).list) };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/students/:id/tags/marks',
      summary:
        'How many marks of the period carry each tag, for the tag sheet (filter.tags): the marks of the period (of one subject, on the subject screen), and for each set of tags their lessons show how many marks have it; any tags ticked, any or all, sum the sets that pass',
      tags: ['tags'],
      access: 'member',
      params: z.object({ id }),
      query: periodQuery.extend({ subject: id.optional() }),
      response: z.object({
        /** every mark of the period, tagged or not (the count with no tag ticked) */
        total: z.number(),
        sets: z.array(z.object({ tags: z.array(z.string()), count: z.number() })),
      }),
      errors: { 404: 'No such child or period' },
    },
    async (req, { params, query }) => {
      const ctx = await loadChild(deps, req, params.id);
      const p = resolvePeriod(ctx, query);
      // the same marks and the same lesson tags as the feed (students/feed.ts), so N is what the list then shows
      const { byLesson } = await lessonTagsIn(db, ctx, p);
      const sets = new Map<string, { tags: string[]; count: number }>();
      let total = 0;
      for (const m of await marksIn(db, ctx.student.id, p)) {
        if (query.subject && m.subjectId !== query.subject) continue;
        total += 1;
        const tags = [...((m.lessonId && byLesson.get(m.lessonId)) || [])].sort();
        if (!tags.length) continue;
        const key = tags.join(',');
        const set = sets.get(key);
        if (set) set.count += 1;
        else sets.set(key, { tags, count: 1 });
      }
      return { total, sets: [...sets.values()] };
    },
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/students/:id/tags/check',
      summary:
        '"Check on the timetable" (tagEdit.check): where a draft tag would land on the child’s lessons in the next two weeks; nothing is stored',
      tags: ['tags'],
      access: 'member',
      params: z.object({ id }),
      body: draftIn,
      response: z.object({ hits: z.array(hitOut) }),
      errors: { 404: 'No such child' },
    },
    async (req, { params, body }) => {
      const ctx = await loadChild(deps, req, params.id);
      const draft = {
        id: 'draft',
        keywords: body.keywords,
        fields: body.fields,
        lessonTypes: body.lessonTypes,
        subjectNames: body.subjectNames,
        studentIds: null,
        enabled: true,
      };
      const from: ISODate = ctx.today;
      const drafts = await liveHits(db, ctx.student.id, [draft], { from, to: addDays(from, TAG_DAYS - 1) });
      const tag = { id: 'draft', name: '', icon: null, tone: 'normal' as const, presetKey: null };
      return { hits: await withLessons(drafts.map((h) => ({ ...h, tag }))) };
    },
  );

  return r;
}
