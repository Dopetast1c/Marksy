import { and, asc, eq, gt } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { hashPassword } from '../auth/password';
import { lessons, lessonTags, memberships, userStudentAccess, users } from '../db/schema';
import { DEMO_LOGINS, DEMO_PASSWORD, demoFamilyId, demoStudents, seedDemo } from '../seed/seed';

// Tags (tags.title) and the tag editor (docs/design.md 6.3): who sees and edits which tag, the live check that stores
// nothing, and "is this a test" following the tag with preset key test, whatever it is called.

const db = testDb();
// Thursday 15 October 2026, 19:12 in the demo's time zone
const NOW = new Date('2026-10-15T16:12:00Z');
const TODAY = '2026-10-15';

type Agent = ReturnType<typeof request.agent>;
type Tag = { id: string; name: string; presetKey: string | null; studentIds: string[] | null; editable: boolean };

async function signIn(login: string): Promise<Agent> {
  const agent = request.agent(testApp({ now: () => NOW }));
  expect((await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD })).status).toBe(200);
  return agent;
}
const tagsOf = async (agent: Agent) => {
  const res = await agent.get('/api/tags');
  expect(res.status).toBe(200);
  return res.body.tags as Tag[];
};
const draft = (over: Record<string, unknown> = {}) => ({
  name: 'Диктант',
  icon: 'pen',
  keywords: ['диктант'],
  fields: ['topic', 'homework'],
  ...over,
});

let familyId: string;
let milena: { id: string };
let mark: { id: string };
let next: typeof lessons.$inferSelect;

beforeEach(async () => {
  await resetDb(db);
  await seedDemo(db, { now: NOW });
  familyId = (await demoFamilyId(db))!;
  const kids = await demoStudents(db);
  milena = kids.find((k) => k.grade === 7)!;
  mark = kids.find((k) => k.grade === 1)!;
  [next] = (await db
    .select()
    .from(lessons)
    .where(and(eq(lessons.studentId, milena.id), gt(lessons.date, TODAY)))
    .orderBy(asc(lessons.date), asc(lessons.slot))
    .limit(1)) as [typeof lessons.$inferSelect];
});
afterEach(settle);

/** A test only through the topic of Milena's next lesson: no lesson type, so the tag alone decides */
async function topicTest(agent: Agent) {
  await db.update(lessons).set({ topic: 'Контрольная работа №2', lessonType: null }).where(eq(lessons.id, next.id));
  // any tag change recomputes; this one changes nothing but the hits
  const test = (await tagsOf(agent)).find((t) => t.presetKey === 'test')!;
  const full = (await db.select().from(lessonTags).where(eq(lessonTags.id, test.id)))[0]!;
  await agent.put(`/api/tags/${test.id}`).send({
    name: full.name,
    icon: full.icon,
    tone: full.tone,
    keywords: full.keywords,
    fields: full.fields,
    lessonTypes: full.lessonTypes,
    prepDays: full.prepDays,
  });
  return full;
}
const isTest = async (agent: Agent) => {
  const res = await agent.get(`/api/students/${milena.id}/schedule?day=${next.date}`);
  expect(res.status).toBe(200);
  return (res.body.days[0].lessons as { id: string; isTest: boolean }[]).find((l) => l.id === next.id)!.isTest;
};

describe('a parent', () => {
  it('sees the presets, adds a tag that lands on the timetable, and checks a draft without storing it', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const tags = await tagsOf(mama);
    expect(tags.map((t) => t.presetKey)).toEqual(['poem', 'test', 'essay', 'bring', 'project']);
    expect(tags.every((t) => t.editable)).toBe(true);

    await db.update(lessons).set({ topic: 'Словарный диктант' }).where(eq(lessons.id, next.id));
    // the live check finds it and stores nothing
    const before = (await db.select().from(lessonTags)).length;
    const check = await mama
      .post(`/api/students/${milena.id}/tags/check`)
      .send({ keywords: ['диктант'], fields: ['topic'] });
    expect(check.status).toBe(200);
    expect(check.body.hits).toEqual([
      expect.objectContaining({ lessonId: next.id, field: 'topic', snippet: 'Словарный диктант' }),
    ]);
    expect((await db.select().from(lessonTags)).length).toBe(before);
    expect((await mama.get(`/api/students/${milena.id}/tag-hits`)).body.hits).not.toContainEqual(
      expect.objectContaining({ lessonId: next.id, tag: expect.objectContaining({ name: 'Диктант' }) }),
    );

    const created = await mama.post('/api/tags').send(draft({ keywords: ['Диктант', 'диктант'] }));
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Диктант', keywords: ['Диктант'], studentIds: null, editable: true });
    const hits = (await mama.get(`/api/students/${milena.id}/tag-hits`)).body.hits;
    expect(hits).toContainEqual(
      expect.objectContaining({
        lessonId: next.id,
        subjectName: next.subjectName,
        tag: expect.objectContaining({ name: 'Диктант' }),
      }),
    );
  });

  it('refuses a tag with nothing to look for, or an icon outside the set', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    expect((await mama.post('/api/tags').send(draft({ keywords: [] }))).status).toBe(400);
    expect((await mama.post('/api/tags').send(draft({ keywords: [], lessonTypes: ['test'] }))).status).toBe(201);
    expect((await mama.post('/api/tags').send(draft({ icon: 'rocket' }))).status).toBe(400);
    expect((await mama.post('/api/tags').send(draft({ fields: [] }))).status).toBe(400);
  });

  it('"is this a test" follows the tag with preset key test: renamed it still decides, deleted nothing is a test', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const test = await topicTest(mama);
    expect(await isTest(mama)).toBe(true);

    const renamed = await mama.put(`/api/tags/${test.id}`).send({
      name: 'Самостоятельная',
      icon: test.icon,
      tone: test.tone,
      keywords: test.keywords,
      fields: test.fields,
      lessonTypes: test.lessonTypes,
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ name: 'Самостоятельная', presetKey: 'test' });
    expect(await isTest(mama)).toBe(true);

    expect((await mama.delete(`/api/tags/${test.id}`)).status).toBe(204);
    expect(await isTest(mama)).toBe(false);
    // a tag of the same name is not the test tag
    await mama.post('/api/tags').send(draft({ name: 'Контрольная', keywords: ['контрольн'] }));
    expect(await isTest(mama)).toBe(false);
  });
});

describe('a student', () => {
  it('sees the tags that apply to them, adds one for themselves only, and edits only their own', async () => {
    const milenaApp = await signIn(DEMO_LOGINS.student);
    const tags = await tagsOf(milenaApp);
    expect(tags.length).toBe(5);
    expect(tags.every((t) => !t.editable)).toBe(true);

    // a family tag, or a tag for anyone else, is not theirs to add
    expect((await milenaApp.post('/api/tags').send(draft())).status).toBe(403);
    expect((await milenaApp.post('/api/tags').send(draft({ studentIds: [mark.id] }))).status).toBe(403);
    const own = await milenaApp.post('/api/tags').send(draft({ studentIds: [milena.id] }));
    expect(own.status).toBe(201);
    expect(own.body).toMatchObject({ studentIds: [milena.id], editable: true });
    expect(
      (await milenaApp.put(`/api/tags/${own.body.id}`).send(draft({ name: 'Мой диктант', studentIds: [milena.id] })))
        .status,
    ).toBe(200);
    const preset = tags.find((t) => t.presetKey === 'poem')!;
    expect((await milenaApp.put(`/api/tags/${preset.id}`).send(draft({ studentIds: [milena.id] }))).status).toBe(403);
    expect((await milenaApp.delete(`/api/tags/${preset.id}`)).status).toBe(403);

    // their parents see and edit it in this family; the other family, which follows Mark, never sees it
    const mama = await signIn(DEMO_LOGINS.parent);
    expect((await tagsOf(mama)).find((t) => t.id === own.body.id)).toMatchObject({
      name: 'Мой диктант',
      editable: true,
    });
    const papa = await signIn(DEMO_LOGINS.otherParent);
    const theirs = await tagsOf(papa);
    expect(theirs.map((t) => t.id)).not.toContain(own.body.id);
    expect((await papa.put(`/api/tags/${own.body.id}`).send(draft())).status).toBe(404);
    expect((await papa.delete(`/api/tags/${own.body.id}`)).status).toBe(404);
    expect((await milenaApp.delete(`/api/tags/${own.body.id}`)).status).toBe(204);
  });

  it('keeps their own tag theirs alone: a parent changes the rest of it, never whom it is for', async () => {
    const milenaApp = await signIn(DEMO_LOGINS.student);
    const own = (await milenaApp.post('/api/tags').send(draft({ studentIds: [milena.id] }))).body as Tag;
    const mama = await signIn(DEMO_LOGINS.parent);
    for (const studentIds of [[milena.id, mark.id], null]) {
      const res = await mama.put(`/api/tags/${own.id}`).send(draft({ name: 'Диктант!', studentIds }));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ name: 'Диктант!', studentIds: [milena.id] });
    }
    // and it stays theirs to change
    expect((await milenaApp.put(`/api/tags/${own.id}`).send(draft({ studentIds: [milena.id] }))).status).toBe(200);
  });

  it('has a limit on tags of their own, and the family one on all its tags', async () => {
    const [student] = await db.select().from(users).where(eq(users.login, DEMO_LOGINS.student));
    const row = (i: number) => ({
      familyId,
      createdBy: student!.id,
      name: `Тег ${i}`,
      keywords: [`слово${i}`],
      fields: ['topic' as const],
      studentIds: [milena.id],
    });
    await db.insert(lessonTags).values(Array.from({ length: 20 }, (_, i) => row(i)));
    const milenaApp = await signIn(DEMO_LOGINS.student);
    const more = await milenaApp.post('/api/tags').send(draft({ studentIds: [milena.id] }));
    expect(more.status).toBe(409);
    expect(more.body.error.code).toBe('too_many_tags');
    const mama = await signIn(DEMO_LOGINS.parent);
    expect((await mama.post('/api/tags').send(draft())).status).toBe(201);
    await db.insert(lessonTags).values(Array.from({ length: 80 }, (_, i) => ({ ...row(100 + i), createdBy: null })));
    expect((await mama.post('/api/tags').send(draft())).status).toBe(409);
  });
});

describe('a parent kept from a child', () => {
  it('never sees a tag for that child alone, never learns its id, and keeps it on a shared tag', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const forMilena = (await mama.post('/api/tags').send(draft({ name: 'Только Милене', studentIds: [milena.id] })))
      .body as Tag;
    const shared = (await mama.post('/api/tags').send(draft({ name: 'Обоим', studentIds: [milena.id, mark.id] })))
      .body as Tag;

    // a parent of this family who sees Mark only
    const [aunt] = await db
      .insert(users)
      .values({ login: 'aunt@example.com', displayName: 'Тётя', passwordHash: await hashPassword(DEMO_PASSWORD) })
      .returning();
    await db.insert(memberships).values({ userId: aunt!.id, familyId, role: 'parent' });
    await db.insert(userStudentAccess).values({ userId: aunt!.id, familyId, studentId: mark.id });
    const auntApp = await signIn('aunt@example.com');

    const seen = await tagsOf(auntApp);
    expect(seen.map((t) => t.id)).not.toContain(forMilena.id);
    expect(JSON.stringify(seen)).not.toContain(milena.id);
    expect(seen.find((t) => t.id === shared.id)!.studentIds).toEqual([mark.id]);
    expect((await auntApp.put(`/api/tags/${forMilena.id}`).send(draft())).status).toBe(404);
    expect((await auntApp.post('/api/tags').send(draft({ studentIds: [milena.id] }))).status).toBe(404);
    expect((await auntApp.get(`/api/students/${milena.id}/tag-hits`)).status).toBe(404);

    // changing the shared tag keeps Milena on it
    const changed = await auntApp.put(`/api/tags/${shared.id}`).send(draft({ name: 'Обоим!', studentIds: [mark.id] }));
    expect(changed.status).toBe(200);
    expect(changed.body.studentIds).toEqual([mark.id]);
    const [row] = await db.select().from(lessonTags).where(eq(lessonTags.id, shared.id));
    expect([...row!.studentIds!].sort()).toEqual([milena.id, mark.id].sort());
  });
});
