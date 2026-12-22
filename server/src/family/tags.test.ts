import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settle } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import {
  families,
  lessons,
  lessonTagHits,
  lessonTags,
  markEvents,
  memberships,
  notifications,
  users,
} from '../db/schema';
import { recomputeTagsJob } from '../jobs/recompute-tags';
import { runJobs } from '../jobs/runner';
import { seedTagsJob } from '../jobs/seed-tags';
import { DEMO_LOGINS, demoFamilyId, demoStudents, seedDemo } from '../seed/seed';
import { followAgain, stopFollowing } from './children';
import { forgetChildTags, recomputeFamilyTags, recomputeStudentTags, recomputeTagHits, seedFamilyTags } from './tags';

// The family's tags in the timetable (docs/design.md 6.3): presets copied once per family, hits recomputed from the
// child's lessons whenever they or the tags or the child's link change, the same rows every time, and nothing sent.

const db = testDb();
// Thursday 15 October 2026, 19:12 in the demo's time zone
const NOW = new Date('2026-10-15T16:12:00Z');
const TODAY = '2026-10-15';

let familyId: string;
let milena: { id: string };

beforeEach(async () => {
  await resetDb(db);
  await seedDemo(db, { now: NOW });
  familyId = (await demoFamilyId(db))!;
  milena = (await demoStudents(db)).find((k) => k.grade === 7)!;
});
afterEach(settle);

const liveHits = (studentId: string) =>
  db
    .select()
    .from(lessonTagHits)
    .where(
      and(
        eq(lessonTagHits.familyId, familyId),
        eq(lessonTagHits.studentId, studentId),
        isNull(lessonTagHits.removedAt),
      ),
    );

/** Puts a test on Milena's next lesson through its topic and returns the lesson */
async function testOnNextLesson() {
  const [next] = await db
    .select()
    .from(lessons)
    .where(and(eq(lessons.studentId, milena.id), gt(lessons.date, TODAY)))
    .orderBy(asc(lessons.date), asc(lessons.slot))
    .limit(1);
  await db.update(lessons).set({ topic: 'Контрольная работа №2' }).where(eq(lessons.id, next!.id));
  await recomputeStudentTags(db, milena.id, NOW);
  return next!;
}

describe('presets', () => {
  it('are copied once per family: named in the language given, with the stems of its diaries', async () => {
    const tags = await db.select().from(lessonTags).where(eq(lessonTags.familyId, familyId));
    expect(tags.map((t) => t.presetKey).sort()).toEqual(['bring', 'essay', 'poem', 'project', 'test']);
    expect(tags.find((t) => t.presetKey === 'test')!.name).toBe('Контрольная');
    // a second call copies nothing, and a deleted preset never comes back
    await db.delete(lessonTags).where(and(eq(lessonTags.familyId, familyId), eq(lessonTags.presetKey, 'poem')));
    expect(await seedFamilyTags(db, familyId, { lang: 'ru' })).toBe(false);
    expect((await db.select().from(lessonTags).where(eq(lessonTags.familyId, familyId))).length).toBe(4);

    // a family that connects in English gets English names and the stems of its diary's language too
    const [fresh] = await db.insert(families).values({ name: 'Fresh', settings: {} }).returning();
    expect(await seedFamilyTags(db, fresh!.id, { lang: 'en', contentLanguages: ['ru'] })).toBe(true);
    const test = (await db.select().from(lessonTags).where(eq(lessonTags.familyId, fresh!.id))).find(
      (t) => t.presetKey === 'test',
    )!;
    expect(test.name).toBe('Test');
    expect(test.keywords).toEqual(expect.arrayContaining(['test', 'контрольн']));
    expect(test.lessonTypes).toEqual(['test']);
  });

  it('never give a family a preset it already has: a row from before tags stays, only the missing ones come', async () => {
    // the demo seed of an older release: two presets without the flag
    await db.delete(lessonTags).where(and(eq(lessonTags.familyId, familyId), sql`${lessonTags.presetKey} <> 'test'`));
    const [old] = await db
      .update(lessonTags)
      .set({ keywords: ['контрольн'] })
      .where(eq(lessonTags.familyId, familyId))
      .returning();
    await db
      .update(families)
      .set({ settings: sql`${families.settings} - 'tags_seeded'` })
      .where(eq(families.id, familyId));

    expect(await runJobs(db, [seedTagsJob])).toEqual(['seed-family-tags']);
    const tags = await db.select().from(lessonTags).where(eq(lessonTags.familyId, familyId));
    expect(tags.map((t) => t.presetKey).sort()).toEqual(['bring', 'essay', 'poem', 'project', 'test']);
    expect(tags.find((t) => t.presetKey === 'test')).toMatchObject({ id: old!.id, keywords: ['контрольн'] });
  });

  it('reach families from before tags once, in their admin’s language, and send nothing', async () => {
    await db.delete(lessonTags).where(eq(lessonTags.familyId, familyId));
    await db
      .update(families)
      .set({ settings: sql`${families.settings} - 'tags_seeded'` })
      .where(eq(families.id, familyId));
    const [parent] = await db.select().from(users).where(eq(users.login, DEMO_LOGINS.parent));
    await db.update(users).set({ locale: 'en' }).where(eq(users.id, parent!.id));
    const before = {
      notifications: (await db.select().from(notifications)).length,
      events: (await db.select().from(markEvents)).length,
    };

    expect(await runJobs(db, [seedTagsJob])).toEqual(['seed-family-tags']);
    const tags = await db.select().from(lessonTags).where(eq(lessonTags.familyId, familyId));
    expect(tags.map((t) => t.name).sort()).toEqual(['Bring', 'Essay', 'Poem', 'Project', 'Test']);
    // the demo diaries are Russian: their stems are there too
    expect(tags.find((t) => t.presetKey === 'test')!.keywords).toContain('контрольн');
    // the family already seeded by the demo is left as it was
    const [admin] = await db
      .select({ familyId: memberships.familyId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(users.login, DEMO_LOGINS.otherParent));
    expect((await db.select().from(lessonTags).where(eq(lessonTags.familyId, admin!.familyId))).length).toBe(5);
    expect((await db.select().from(notifications)).length).toBe(before.notifications);
    expect((await db.select().from(markEvents)).length).toBe(before.events);
  });
});

describe('the recompute job of an update', () => {
  it('matches every family’s hits again once: a stale hit goes, a missing one comes back, nothing is sent', async () => {
    // the job uses the clock: the seed's
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      const next = await testOnNextLesson();
      const [test] = await db
        .select()
        .from(lessonTags)
        .where(and(eq(lessonTags.familyId, familyId), eq(lessonTags.presetKey, 'test')));
      const [other] = await db
        .select()
        .from(lessons)
        .where(and(eq(lessons.studentId, milena.id), gt(lessons.date, next.date)))
        .orderBy(asc(lessons.date), asc(lessons.slot))
        .limit(1);
      // what an older release left: a hit on a lesson that names no test, and the real one gone
      await db.delete(lessonTagHits).where(eq(lessonTagHits.dueLessonId, next.id));
      await db.insert(lessonTagHits).values({
        familyId,
        studentId: milena.id,
        tagId: test!.id,
        dueLessonId: other!.id,
        dueDate: other!.date,
        field: 'homework',
        snippet: 'старое',
      });
      const sent = (await db.select().from(notifications)).length;

      expect(await runJobs(db, [recomputeTagsJob])).toEqual(['recompute-tag-hits-1.2.2']);
      const hits = (await liveHits(milena.id)).filter((h) => h.tagId === test!.id);
      expect(hits.map((h) => h.dueLessonId)).toContain(next.id);
      expect(hits.map((h) => h.dueLessonId)).not.toContain(other!.id);
      expect((await db.select().from(notifications)).length).toBe(sent);
      // once only
      expect(await runJobs(db, [recomputeTagsJob])).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('hits', () => {
  it('are the same rows every time: recomputing twice changes nothing', async () => {
    const next = await testOnNextLesson();
    const first = await liveHits(milena.id);
    expect(first.some((h) => h.dueLessonId === next.id && h.field === 'topic')).toBe(true);
    await recomputeTagHits(db, familyId, milena.id, NOW);
    await recomputeFamilyTags(db, familyId, NOW);
    const second = await liveHits(milena.id);
    expect(second.map((h) => h.id).sort()).toEqual(first.map((h) => h.id).sort());
  });

  it('follow the tag: a renamed test tag still matches, a switched-off one keeps no hits, and back is the same row', async () => {
    const next = await testOnNextLesson();
    const [test] = await db
      .select()
      .from(lessonTags)
      .where(and(eq(lessonTags.familyId, familyId), eq(lessonTags.presetKey, 'test')));
    const hitOf = async () =>
      (await liveHits(milena.id)).find((h) => h.tagId === test!.id && h.dueLessonId === next.id);
    const before = await hitOf();
    expect(before).toBeDefined();

    await db.update(lessonTags).set({ name: 'Самостоятельная' }).where(eq(lessonTags.id, test!.id));
    await recomputeFamilyTags(db, familyId, NOW);
    expect((await hitOf())?.id).toBe(before!.id);

    await db.update(lessonTags).set({ enabled: false }).where(eq(lessonTags.id, test!.id));
    await recomputeFamilyTags(db, familyId, NOW);
    expect(await hitOf()).toBeUndefined();
    const [gone] = await db.select().from(lessonTagHits).where(eq(lessonTagHits.id, before!.id));
    expect(gone!.removedAt).not.toBeNull();

    await db.update(lessonTags).set({ enabled: true }).where(eq(lessonTags.id, test!.id));
    await recomputeFamilyTags(db, familyId, NOW);
    expect((await hitOf())?.id).toBe(before!.id);
  });

  it('follow the child’s link: none while the family stops following, back when it follows again', async () => {
    await testOnNextLesson();
    expect((await liveHits(milena.id)).length).toBeGreaterThan(0);
    expect(await stopFollowing(db, familyId, milena.id)).toBe('stopped');
    expect(await liveHits(milena.id)).toEqual([]);
    // not even removed rows: the diary text in their snippets goes with them
    const kept = await db
      .select()
      .from(lessonTagHits)
      .where(and(eq(lessonTagHits.familyId, familyId), eq(lessonTagHits.studentId, milena.id)));
    expect(kept).toEqual([]);
    await followAgain(db, familyId, milena.id, NOW);
    expect((await liveHits(milena.id)).length).toBeGreaterThan(0);
  });

  it('a link that goes takes the child off the family’s tags, and a tag for that child alone goes with them', async () => {
    const mark = (await demoStudents(db)).find((k) => k.grade === 1)!;
    const tag = (name: string, studentIds: string[] | null) => ({
      familyId,
      name,
      keywords: [name.toLowerCase()],
      fields: ['topic' as const],
      studentIds,
    });
    const [alone, both, all] = await db
      .insert(lessonTags)
      .values([tag('Свой', [milena.id]), tag('Обоим', [milena.id, mark.id]), tag('Всем', null)])
      .returning();
    await forgetChildTags(db, familyId, milena.id);
    const left = await db.select().from(lessonTags).where(eq(lessonTags.familyId, familyId));
    expect(left.find((t) => t.id === alone!.id)).toBeUndefined();
    expect(left.find((t) => t.id === both!.id)!.studentIds).toEqual([mark.id]);
    expect(left.find((t) => t.id === all!.id)!.studentIds).toBeNull();
    // the presets (for everyone) stay
    expect(left.filter((t) => t.presetKey).length).toBe(5);
  });

  it('skip a removed lesson and come back with it', async () => {
    const next = await testOnNextLesson();
    await db.update(lessons).set({ removedAt: NOW }).where(eq(lessons.id, next.id));
    await recomputeStudentTags(db, milena.id, NOW);
    expect((await liveHits(milena.id)).some((h) => h.dueLessonId === next.id)).toBe(false);
    await db.update(lessons).set({ removedAt: null }).where(eq(lessons.id, next.id));
    await recomputeStudentTags(db, milena.id, NOW);
    expect((await liveHits(milena.id)).some((h) => h.dueLessonId === next.id)).toBe(true);
  });
});
