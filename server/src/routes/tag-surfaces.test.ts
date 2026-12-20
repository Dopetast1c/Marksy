import { and, asc, desc, eq, gt, gte, isNotNull, isNull, lt, lte } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import {
  familyStudents,
  lessonOverrides,
  lessons,
  lessonTagHits,
  lessonTags,
  marks,
  memberships,
  userStudentAccess,
  users,
} from '../db/schema';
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
/** Attention (screen.events) as a whole; Home shows its first five */
const allEventsOf = async (a: Agent, studentId: string) => {
  const res = await a.get(`/api/students/${studentId}/events?period=week`);
  expect(res.status).toBe(200);
  return res.body.items as Event[];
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

  it('counts the period’s marks of each tag for the tag sheet, as many as the list then shows', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const tagged = await db
      .select({ lessonId: marks.lessonId, subjectId: marks.subjectId })
      .from(marks)
      .innerJoin(lessons, eq(lessons.id, marks.lessonId))
      .where(and(eq(marks.studentId, milena.id), isNotNull(marks.lessonId), lte(marks.date, TODAY)))
      .orderBy(desc(marks.date))
      .limit(3);
    await db.update(lessons).set({ topic: 'Словарный диктант' }).where(eq(lessons.id, tagged[0]!.lessonId!));
    await db.update(lessons).set({ topic: 'Диктант' }).where(eq(lessons.id, tagged[1]!.lessonId!));
    await db.update(lessons).set({ topic: 'Словарные слова' }).where(eq(lessons.id, tagged[2]!.lessonId!));
    const dictation = (await mama.post('/api/tags').send({ name: 'Диктант', keywords: ['диктант'], fields: ['topic'] }))
      .body as Tag;
    const words = (await mama.post('/api/tags').send({ name: 'Слова', keywords: ['словарн'], fields: ['topic'] }))
      .body as Tag;

    /** the marks the feed shows under a query, every page */
    const listed = async (q: string) => {
      let n = 0;
      for (let cursor: number | null = 0; cursor !== null;) {
        const res = await mama.get(`/api/students/${milena.id}/marks?period=year&comments=none&${q}&cursor=${cursor}`);
        expect(res.status).toBe(200);
        n += (res.body.items as { type: string }[]).filter((i) => i.type === 'mark').length;
        cursor = res.body.next as number | null;
      }
      return n;
    };
    type Counts = { total: number; sets: { tags: string[]; count: number }[] };
    const sum = (c: Counts, pass: (tags: string[]) => boolean) =>
      c.sets.filter((s) => pass(s.tags)).reduce((n, s) => n + s.count, 0);

    const res = await mama.get(`/api/students/${milena.id}/tags/marks?period=year`);
    expect(res.status).toBe(200);
    const counts = res.body as Counts;
    expect(counts.total).toBe(await listed('limit=200'));
    expect(sum(counts, (t) => t.includes(dictation.id))).toBe(await listed(`tags=${dictation.id}`));
    expect(sum(counts, (t) => t.includes(dictation.id))).toBeGreaterThanOrEqual(2);
    expect(sum(counts, (t) => t.includes(dictation.id) || t.includes(words.id))).toBe(
      await listed(`tags=${dictation.id},${words.id}&tagMode=any`),
    );
    expect(sum(counts, (t) => t.includes(dictation.id) && t.includes(words.id))).toBe(
      await listed(`tags=${dictation.id},${words.id}&tagMode=all`),
    );

    // on the subject screen, that subject's marks only
    const sid = tagged[0]!.subjectId;
    const one = (await mama.get(`/api/students/${milena.id}/tags/marks?period=year&subject=${sid}`)).body as Counts;
    expect(one.total).toBe(await listed(`subject=${sid}&limit=200`));
    expect(sum(one, (t) => t.includes(dictation.id))).toBe(await listed(`subject=${sid}&tags=${dictation.id}`));

    // never without a session
    const stranger = request.agent(testApp({ now: () => NOW }));
    expect((await stranger.get(`/api/students/${milena.id}/tags/marks?period=year`)).status).toBe(401);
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
    const other = await secondFamilyFollowsMilena();
    const [next] = await lessonsAhead();
    await db.update(lessons).set({ topic: 'Клей и ножницы' }).where(eq(lessons.id, next!.id));
    await db.insert(lessonTags).values({
      familyId: other,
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

  it('merges the same tag of a student’s two families into one, with the stricter settings', async () => {
    const other = await secondFamilyFollowsMilena();
    const ahead = await lessonsAhead();
    const next = ahead[0]!;
    const far = ahead.find((l) => l.date >= '2026-10-21')!;
    expect(far).toBeDefined();
    await db.update(lessons).set({ topic: 'Контрольная работа: клей' }).where(eq(lessons.id, next.id));
    await db.update(lessons).set({ topic: 'Стихи о осени' }).where(eq(lessons.id, far.id));
    // the family's own tags: the same name (case and spaces aside) merges, another name stays apart
    await db.insert(lessonTags).values([
      { familyId, name: 'Клей', keywords: ['клей'], fields: ['topic'] },
      { familyId: other, name: ' КЛЕЙ ', keywords: ['клей'], fields: ['topic'], tone: 'important' },
      { familyId: other, name: 'Их тег', keywords: ['клей'], fields: ['topic'] },
    ]);
    // the other family gives poems more time
    await db
      .update(lessonTags)
      .set({ prepDays: 10 })
      .where(and(eq(lessonTags.familyId, other), eq(lessonTags.presetKey, 'poem')));
    // a past marked lesson with a test
    const [past] = await db
      .select({ id: marks.id, lessonId: marks.lessonId })
      .from(marks)
      .where(and(eq(marks.studentId, milena.id), isNotNull(marks.lessonId), lte(marks.date, TODAY)))
      .orderBy(desc(marks.date))
      .limit(1);
    await db.update(lessons).set({ topic: 'Контрольная работа №1' }).where(eq(lessons.id, past!.lessonId!));
    await recomputeStudentTags(db, milena.id, NOW);
    const [ourTest] = await db
      .select()
      .from(lessonTags)
      .where(and(eq(lessonTags.familyId, familyId), eq(lessonTags.presetKey, 'test')));
    const [theirTest] = await db
      .select()
      .from(lessonTags)
      .where(and(eq(lessonTags.familyId, other), eq(lessonTags.presetKey, 'test')));

    const student = await signIn(DEMO_LOGINS.student);
    type Note = { tag: { id: string; name: string; tone: string } };
    const lessonOf = async (a: Agent, day: string, id: string) => {
      const res = await a.get(`/api/students/${milena.id}/schedule?day=${day}`);
      expect(res.status).toBe(200);
      return (res.body.days[0].lessons as { id: string; isTest: boolean; tags: Note[] }[]).find((l) => l.id === id)!;
    };
    // the lesson: one note per tag, the current family's test, the important one's tone
    const shown = await lessonOf(student, next.date, next.id);
    expect(shown.tags.map((n) => n.tag.name).sort()).toEqual(['Их тег', 'Клей', 'Контрольная']);
    expect(shown.tags.find((n) => n.tag.name === 'Контрольная')!.tag.id).toBe(ourTest!.id);
    expect(shown.tags.find((n) => n.tag.name === 'Клей')!.tag.tone).toBe('important');
    expect(shown.isTest).toBe(true);

    // the filter sheet lists each once; filtering by either family's test finds the mark, which carries it once
    const list = (await student.get(`/api/students/${milena.id}/tags`)).body.tags as Tag[];
    expect(list.filter((t) => t.presetKey === 'test')).toHaveLength(1);
    expect(list.filter((t) => t.name.trim().toLocaleLowerCase() === 'клей')).toHaveLength(1);
    expect(list.map((t) => t.name)).toContain('Их тег');
    for (const id of [ourTest!.id, theirTest!.id]) {
      const feed = await student.get(`/api/students/${milena.id}/marks?period=year&tags=${id}`);
      const item = (feed.body.items as { id: string; tagIds: string[] }[]).find((i) => i.id === past!.id)!;
      expect(item.tagIds).toEqual([ourTest!.id]);
    }

    // Attention and "In the timetable now": one row per tag; the poem from the larger prep days
    const events = (await allEventsOf(student, milena.id)).filter((e) => e.kind === 'tag');
    expect(events.filter((e) => e.link.lessonId === next.id).map((e) => e.facts.tag!.name)).toHaveLength(3);
    expect(events.some((e) => e.link.lessonId === far.id)).toBe(true);
    const now = (await student.get(`/api/students/${milena.id}/tag-hits`)).body.hits as {
      lessonId: string;
      tag: { name: string };
    }[];
    expect(now.filter((h) => h.lessonId === next.id && h.tag.name === 'Контрольная')).toHaveLength(1);

    // the parents see their own family's tags only, with their own settings
    const mama = await signIn(DEMO_LOGINS.parent);
    const theirs = await lessonOf(mama, next.date, next.id);
    expect(theirs.tags.map((n) => n.tag.name).sort()).toEqual(['Клей', 'Контрольная']);
    expect(theirs.tags.find((n) => n.tag.name === 'Клей')!.tag.tone).toBe('normal');
    expect((await allEventsOf(mama, milena.id)).some((e) => e.link.lessonId === far.id)).toBe(false);
  });
});

/** The second household follows Milena too, and Milena is a student member there; returns its id */
async function secondFamilyFollowsMilena() {
  const [other] = await db
    .select({ familyId: memberships.familyId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(users.login, DEMO_LOGINS.otherParent));
  const [milenaUser] = await db.select().from(users).where(eq(users.login, DEMO_LOGINS.student));
  await db.insert(familyStudents).values({ familyId: other!.familyId, studentId: milena.id, linkedAt: NOW });
  await db.insert(memberships).values({ userId: milenaUser!.id, familyId: other!.familyId, role: 'student' });
  // as joining by invite gives it (family/invites.ts)
  await db
    .insert(userStudentAccess)
    .values({ userId: milenaUser!.id, familyId: other!.familyId, studentId: milena.id });
  return other!.familyId;
}

describe('a mark’s tags and its lesson’s hits', () => {
  it('are the same inside the hits’ 30 days: one matching, the same due lesson, the same lesson that won’t take place', async () => {
    const mama = await signIn(DEMO_LOGINS.parent);
    const recent = await db
      .select({ id: marks.id, lessonId: marks.lessonId, date: marks.date })
      .from(marks)
      .where(
        and(
          eq(marks.studentId, milena.id),
          isNotNull(marks.lessonId),
          lte(marks.date, TODAY),
          gte(marks.date, '2026-09-15'),
        ),
      )
      .orderBy(desc(marks.date));
    expect(recent.length).toBeGreaterThan(3);
    const lessonIds = [...new Set(recent.map((m) => m.lessonId!))];
    // tests on some lessons, a poem set as homework at a lesson before another, and a test on a lesson that won't take place
    await db.update(lessons).set({ topic: 'Контрольная работа' }).where(eq(lessons.id, lessonIds[0]!));
    await db.update(lessons).set({ topic: 'К/р №3' }).where(eq(lessons.id, lessonIds[2]!));
    const [due] = await db.select().from(lessons).where(eq(lessons.id, lessonIds[1]!));
    const [setAt] = await db
      .select()
      .from(lessons)
      .where(and(eq(lessons.studentId, milena.id), eq(lessons.subjectId, due!.subjectId), lt(lessons.date, due!.date)))
      .orderBy(desc(lessons.date))
      .limit(1);
    if (setAt) await db.update(lessons).set({ homework: 'выучить стихотворение' }).where(eq(lessons.id, setAt.id));
    await db.update(lessons).set({ topic: 'Контрольная работа' }).where(eq(lessons.id, lessonIds[3]!));
    await db
      .insert(lessonOverrides)
      .values({ studentId: milena.id, lessonId: lessonIds[3]!, cancelled: true, setAt: NOW });
    await recomputeStudentTags(db, milena.id, NOW);

    const feed = await mama.get(`/api/students/${milena.id}/marks?period=year&limit=200`);
    expect(feed.status).toBe(200);
    const items = feed.body.items as { type: string; id: string; tagIds: string[] }[];
    const stored = await db
      .select({ tagId: lessonTagHits.tagId, lessonId: lessonTagHits.dueLessonId })
      .from(lessonTagHits)
      .innerJoin(lessonTags, eq(lessonTags.id, lessonTagHits.tagId))
      .where(
        and(
          eq(lessonTagHits.familyId, familyId),
          eq(lessonTagHits.studentId, milena.id),
          eq(lessonTags.enabled, true),
          isNull(lessonTagHits.removedAt),
        ),
      );
    let tagged = 0;
    for (const m of recent) {
      const shown = [...items.find((i) => i.id === m.id)!.tagIds].sort();
      const hits = stored.filter((h) => h.lessonId === m.lessonId).map((h) => h.tagId);
      expect(shown).toEqual([...new Set(hits)].sort());
      if (shown.length) tagged++;
    }
    expect(tagged).toBeGreaterThan(0);
    // the lesson that won't take place carries nothing either way
    expect(stored.some((h) => h.lessonId === lessonIds[3])).toBe(false);
  });
});
