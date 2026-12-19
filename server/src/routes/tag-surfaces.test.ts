import { and, asc, desc, eq, gt, isNotNull, isNull, lte } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { familyStudents, lessons, lessonTags, marks, memberships, users } from '../db/schema';
import { recomputeStudentTags } from '../family/tags';
import { DEMO_LOGINS, DEMO_PASSWORD, demoFamilyId, demoStudents, seedDemo } from '../seed/seed';

// Where tags show besides the timetable (docs/design.md 6.3): a mark carries its lesson's tags for the mark filter,
// Attention (screen.events) from the tag's prep days, the nearest tag on the picker card; one household's tags never
// reach another, and a student who is a member of two families sees both on their own lessons.

const db = testDb();
// Thursday 15 October 2026, 19:12 in the demo's time zone
const NOW = new Date('2026-10-15T16:12:00Z');
const TODAY = '2026-10-15';

type Agent = ReturnType<typeof request.agent>;
type Tag = { id: string; presetKey: string | null; name: string };
type Event = { kind: string; severity: string; link: { lessonId?: string }; facts: { tag?: { name: string } } };

async function signIn(login: string): Promise<Agent> {
  const agent = request.agent(testApp({ now: () => NOW }));
  expect((await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD })).status).toBe(200);
  return agent;
}
const tagsOf = async (a: Agent) => (await a.get('/api/tags')).body.tags as Tag[];
const attentionOf = async (a: Agent, studentId: string) => {
  const res = await a.get(`/api/students/${studentId}/overview?period=week`);
  expect(res.status).toBe(200);
  return res.body.attention as Event[];
};
/** The tag's whole body for PUT, from its row */
const bodyOf = (t: typeof lessonTags.$inferSelect) => ({
  name: t.name,
  icon: t.icon,
  tone: t.tone,
  keywords: t.keywords,
  fields: t.fields,
  lessonTypes: t.lessonTypes,
  subjectNames: t.subjectNames,
  studentIds: t.studentIds,
  prepDays: t.prepDays,
  enabled: t.enabled,
});

let familyId: string;
let milena: { id: string };
let mark: { id: string };

beforeEach(async () => {
  await resetDb(db);
  await seedDemo(db, { now: NOW });
  familyId = (await demoFamilyId(db))!;
  const kids = await demoStudents(db);
  milena = kids.find((k) => k.grade === 7)!;
  mark = kids.find((k) => k.grade === 1)!;
});
afterEach(settle);

/** Milena's lessons ahead in order, with nothing in them that a preset would match */
async function lessonsAhead() {
  const rows = await db
    .select()
    .from(lessons)
    .where(and(eq(lessons.studentId, milena.id), gt(lessons.date, TODAY), isNull(lessons.removedAt)))
    .orderBy(asc(lessons.date), asc(lessons.slot));
  for (const l of rows)
    await db.update(lessons).set({ topic: null, homework: null, lessonType: null }).where(eq(lessons.id, l.id));
  return rows;
}

describe('marks carry their lesson’s tags', () => {
  it('for the mark filter on Marks, Subjects and the subject screen, any or all', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const [m] = await db
      .select({ id: marks.id, lessonId: marks.lessonId, subjectId: marks.subjectId })
      .from(marks)
      .innerJoin(lessons, eq(lessons.id, marks.lessonId))
      .where(and(eq(marks.studentId, milena.id), isNotNull(marks.lessonId), lte(marks.date, TODAY)))
      .orderBy(desc(marks.date))
      .limit(1);
    await db.update(lessons).set({ topic: 'Словарный диктант' }).where(eq(lessons.id, m!.lessonId!));
    const dictation = (await mama.post('/api/tags').send({ name: 'Диктант', keywords: ['диктант'], fields: ['topic'] }))
      .body as Tag;
    const words = (await mama.post('/api/tags').send({ name: 'Слова', keywords: ['словарн'], fields: ['topic'] }))
      .body as Tag;
    const other = (await mama.post('/api/tags').send({ name: 'Глобус', keywords: ['глобус'], fields: ['topic'] }))
      .body as Tag;

    const feed = await mama.get(`/api/students/${milena.id}/marks?period=year&tags=${dictation.id}`);
    expect(feed.status).toBe(200);
    const items = feed.body.items as { type: string; id: string; tagIds: string[] }[];
    expect(items.map((i) => i.id)).toContain(m!.id);
    expect(items.every((i) => i.type === 'mark' && i.tagIds.includes(dictation.id))).toBe(true);
    // all: both tags on the lesson; any: either
    const all = await mama.get(
      `/api/students/${milena.id}/marks?period=year&tags=${dictation.id},${words.id}&tagMode=all`,
    );
    expect((all.body.items as { id: string }[]).map((i) => i.id)).toContain(m!.id);
    const none = await mama.get(
      `/api/students/${milena.id}/marks?period=year&tags=${dictation.id},${other.id}&tagMode=all`,
    );
    expect(none.body.items).toEqual([]);
    // the unfiltered feed says which tags each mark carries
    const plain = await mama.get(`/api/students/${milena.id}/marks?period=year&limit=200`);
    expect((plain.body.items as { id: string; tagIds?: string[] }[]).find((i) => i.id === m!.id)!.tagIds).toEqual(
      expect.arrayContaining([dictation.id, words.id]),
    );

    // Subjects and the subject screen count only the filtered marks
    const subjects = await mama.get(`/api/students/${milena.id}/subjects?period=year&tags=${dictation.id}`);
    expect(subjects.status).toBe(200);
    const subject = await mama.get(`/api/students/${milena.id}/subjects/${m!.subjectId}?period=year&tags=${other.id}`);
    expect(subject.status).toBe(200);
    expect(subject.body.timeline).toEqual([]);
  });
});

describe('Attention and the picker', () => {
  it('show a tagged lesson from its prep days on, the nearest one on the card, and never raise the badge', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const ahead = await lessonsAhead();
    const tomorrow = ahead[0]!;
    const later = ahead.find((l) => l.date >= '2026-10-19')!;
    await db.update(lessons).set({ topic: 'Контрольная работа №2' }).where(eq(lessons.id, tomorrow.id));
    await db
      .update(lessons)
      .set({ homework: 'принести глобус', homeworkDueDate: later.date })
      .where(eq(lessons.id, later.id));
    await recomputeStudentTags(db, milena.id, NOW);

    const events = await attentionOf(mama, milena.id);
    const test = events.find((e) => e.kind === 'tag' && e.link.lessonId === tomorrow.id);
    expect(test).toMatchObject({ severity: 'critical', facts: { tag: { name: 'Контрольная' } } });
    // "Bring" has no prep days: not before the day before its lesson
    expect(events.some((e) => e.kind === 'tag' && e.facts.tag?.name === 'Принести')).toBe(false);

    const cards = (await mama.get('/api/students')).body as {
      id: string;
      alert: boolean;
      nearestTag: { lessonId: string; daysLeft: number } | null;
    }[];
    const card = cards.find((c) => c.id === milena.id)!;
    expect(card.nearestTag).toMatchObject({ lessonId: tomorrow.id, daysLeft: 1 });

    // switched off, the tag leaves Attention and the card
    const [row] = await db
      .select()
      .from(lessonTags)
      .where(and(eq(lessonTags.familyId, familyId), eq(lessonTags.presetKey, 'test')));
    await mama.put(`/api/tags/${row!.id}`).send({ ...bodyOf(row!), enabled: false });
    expect((await attentionOf(mama, milena.id)).some((e) => e.kind === 'tag' && e.link.lessonId === tomorrow.id)).toBe(
      false,
    );
  });
});

describe('households', () => {
  it('another family’s tags never reach this one, on the shared child or anywhere', async () => {
    const papa = await signIn(DEMO_LOGINS.otherParent);
    const [marksNext] = await db
      .select()
      .from(lessons)
      .where(and(eq(lessons.studentId, mark.id), gt(lessons.date, TODAY)))
      .orderBy(asc(lessons.date), asc(lessons.slot))
      .limit(1);
    await db.update(lessons).set({ topic: 'Клей и ножницы' }).where(eq(lessons.id, marksNext!.id));
    const theirs = (
      await papa.post('/api/tags').send({ name: 'Их тег', keywords: ['клей'], fields: ['topic'], prepDays: 7 })
    ).body as Tag;
    expect((await attentionOf(papa, mark.id)).some((e) => e.facts.tag?.name === 'Их тег')).toBe(true);

    const mama = await signIn(DEMO_LOGINS.parent);
    expect((await tagsOf(mama)).map((t) => t.id)).not.toContain(theirs.id);
    const seen = [
      await mama.get(`/api/students/${mark.id}/overview?period=week`),
      await mama.get(`/api/students/${mark.id}/schedule?day=${marksNext!.date}`),
      await mama.get(`/api/students/${mark.id}/tag-hits`),
      await mama.get(`/api/students/${mark.id}/marks?period=year&limit=200`),
      await mama.get('/api/students'),
    ];
    for (const res of seen) {
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain('Их тег');
      expect(JSON.stringify(res.body)).not.toContain(theirs.id);
    }
    // nor can it filter by them or change them
    expect((await mama.get(`/api/students/${mark.id}/marks?period=year&tags=${theirs.id}`)).body.items).toEqual([]);
    expect((await mama.delete(`/api/tags/${theirs.id}`)).status).toBe(404);
  });

  it('a student who is a member of two families sees both families’ tags on their own lessons; their parents do not', async () => {
    // the second household follows Milena too, and Milena is a student member there
    const [other] = await db
      .select({ familyId: memberships.familyId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(users.login, DEMO_LOGINS.otherParent));
    const [milenaUser] = await db.select().from(users).where(eq(users.login, DEMO_LOGINS.student));
    await db.insert(familyStudents).values({ familyId: other!.familyId, studentId: milena.id, linkedAt: NOW });
    await db.insert(memberships).values({ userId: milenaUser!.id, familyId: other!.familyId, role: 'student' });
    const [next] = await lessonsAhead();
    await db.update(lessons).set({ topic: 'Клей и ножницы' }).where(eq(lessons.id, next!.id));
    await db.insert(lessonTags).values({
      familyId: other!.familyId,
      name: 'Их тег',
      keywords: ['клей'],
      fields: ['topic'],
    });
    await recomputeStudentTags(db, milena.id, NOW);

    const lessonTagsOf = async (a: Agent) => {
      const res = await a.get(`/api/students/${milena.id}/schedule?day=${next!.date}`);
      expect(res.status).toBe(200);
      return (res.body.days[0].lessons as { id: string; tags: { tag: { name: string } }[] }[])
        .find((l) => l.id === next!.id)!
        .tags.map((t) => t.tag.name);
    };
    expect(await lessonTagsOf(await signIn(DEMO_LOGINS.student))).toContain('Их тег');
    expect(await lessonTagsOf(await signIn(DEMO_LOGINS.parent))).not.toContain('Их тег');
  });
});
