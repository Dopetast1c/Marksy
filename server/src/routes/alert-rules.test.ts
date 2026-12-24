import { and, eq, gt, isNull, lte, notInArray } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { lessonTags, marks } from '../db/schema';
import { DEMO_LOGINS, DEMO_PASSWORD, demoStudents, seedDemo } from '../seed/seed';
const db = testDb();
const NOW = new Date('2026-10-15T09:00:00Z');

type Agent = ReturnType<typeof request.agent>;

async function signIn(login: string): Promise<Agent> {
  const agent = request.agent(testApp({ now: () => NOW }));
  expect((await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD })).status).toBe(200);
  return agent;
}

interface Rule {
  id: string;
  studentId: string;
  presetKey: string | null;
  event: string;
  condition: Record<string, unknown>;
  subjects: string[];
  when: string;
  enabled: boolean;
}

describe('notification settings (design.md 11, 5.6)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
  });
  afterEach(settle);

  it('lists the person’s own rules about the children they see, and the default quiet hours', async () => {
    const parent = await signIn(DEMO_LOGINS.parent);
    const kids = await demoStudents(db);
    const res = await parent.get('/api/notifications/settings');
    expect(res.status).toBe(200);
    const rules = res.body.rules as Rule[];
    expect(new Set(rules.map((r) => r.studentId))).toEqual(new Set(kids.map((k) => k.id)));
    expect(rules.find((r) => r.presetKey === 'mark.low')).toMatchObject({ event: 'mark', when: 'now', enabled: true });
    expect(res.body.quietHours).toEqual({ on: true, from: '22:00', to: '07:00' });

    // a student sees only the rules about themselves
    const kid = await signIn(DEMO_LOGINS.student);
    const own = (await kid.get('/api/notifications/settings')).body.rules as Rule[];
    expect(new Set(own.map((r) => r.studentId)).size).toBe(1);
    expect((await request(testApp()).get('/api/notifications/settings')).status).toBe(401);
  });

  it('quiet hours are the person’s own', async () => {
    const parent = await signIn(DEMO_LOGINS.parent);
    const set = await parent.patch('/api/notifications/quiet-hours').send({ from: '21:30' });
    expect(set.body).toEqual({ on: true, from: '21:30', to: '07:00' });
    expect((await parent.patch('/api/notifications/quiet-hours').send({ on: false })).body.on).toBe(false);
    expect((await parent.get('/api/notifications/settings')).body.quietHours).toEqual({
      on: false,
      from: '21:30',
      to: '07:00',
    });
    expect((await parent.patch('/api/notifications/quiet-hours').send({ to: '25:00' })).status).toBe(400);
    const other = await signIn(DEMO_LOGINS.otherParent);
    expect((await other.get('/api/notifications/settings')).body.quietHours.from).toBe('22:00');
  });

  it('a new rule per child; a condition that does not fit the event, or a child not seen, is refused', async () => {
    const parent = await signIn(DEMO_LOGINS.parent);
    const kids = await demoStudents(db);
    const made = await parent.post('/api/notifications/rules').send({
      studentIds: kids.map((k) => k.id),
      event: 'mark',
      condition: { dir: 'band', band: 'top' },
      when: 'evening',
    });
    expect(made.status).toBe(201);
    expect(made.body.rules).toHaveLength(kids.length);
    expect(made.body.rules[0]).toMatchObject({ presetKey: null, condition: { dir: 'band', band: 'top' } });

    const bad = await parent
      .post('/api/notifications/rules')
      .send({ studentIds: [kids[0]!.id], event: 'mark', condition: { dir: 'worse' } });
    expect(bad.status).toBe(400);
    // a summary is always weekly
    const summary = await parent
      .post('/api/notifications/rules')
      .send({ studentIds: [kids[0]!.id], event: 'summary', when: 'now' });
    expect(summary.body.rules[0].when).toBe('weekly');

    // the student cannot make a rule about a sibling
    const kid = await signIn(DEMO_LOGINS.student);
    const ownId = ((await kid.get('/api/notifications/settings')).body.rules as Rule[])[0]!.studentId;
    const sibling = kids.find((k) => k.id !== ownId)!;
    expect(
      (await kid.post('/api/notifications/rules').send({ studentIds: [sibling.id], event: 'absence' })).status,
    ).toBe(404);
  });

  it('a tag rule names only the family’s own tags', async () => {
    const parent = await signIn(DEMO_LOGINS.parent);
    const kids = await demoStudents(db);
    const own = ((await parent.get('/api/tags')).body.tags as { id: string }[]).map((t) => t.id);
    const foreign = (await db.select({ id: lessonTags.id }).from(lessonTags).where(notInArray(lessonTags.id, own)))
      .map((t) => t.id)
      .concat('00000000-0000-4000-8000-000000000000');
    const post = (tags: string[]) =>
      parent
        .post('/api/notifications/rules')
        .send({ studentIds: [kids[0]!.id], event: 'tag', condition: { tags, moments: ['evening'] } });
    const made = await post([own[0]!]);
    expect(made.status).toBe(201);
    for (const id of foreign) expect((await post([own[0]!, id])).status).toBe(400);
    const patch = await parent
      .patch(`/api/notifications/rules/${made.body.rules[0].id as string}`)
      .send({ condition: { tags: [foreign[0]!], moments: ['new'] } });
    expect(patch.status).toBe(400);
  });

  it('checks a draft rule on the last two weeks of the child’s data', async () => {
    const parent = await signIn(DEMO_LOGINS.parent);
    const since = '2026-10-01';
    const storedOf = (studentId: string) =>
      db
        .select({ subjectId: marks.subjectId })
        .from(marks)
        .where(
          and(
            eq(marks.studentId, studentId),
            isNull(marks.removedAt),
            gt(marks.date, since),
            lte(marks.date, '2026-10-15'),
          ),
        );
    // the demo children come in no fixed order, and one of them may have no marks in these two weeks
    let kid: { id: string } | undefined;
    let stored: { subjectId: string }[] = [];
    for (const k of await demoStudents(db)) {
      stored = await storedOf(k.id);
      if (stored.length) {
        kid = k;
        break;
      }
    }
    expect(kid).toBeDefined();

    const check = (body: Record<string, unknown>) =>
      parent.post('/api/notifications/rules/check').send({ studentId: kid!.id, ...body });
    const any = await check({ event: 'mark', condition: { dir: 'any' } });
    expect(any.status).toBe(200);
    expect(any.body.count).toBe(stored.length);
    expect(any.body.lines.length).toBe(Math.min(4, stored.length));

    const one = stored[0]!.subjectId;
    const scoped = await check({ event: 'mark', condition: { dir: 'any' }, subjects: [one] });
    expect(scoped.body.count).toBe(stored.filter((m) => m.subjectId === one).length);

    const top = await check({ event: 'mark', condition: { dir: 'band', band: 'top' } });
    const rest = await check({ event: 'mark', condition: { dir: 'band', band: 'critical' } });
    expect(top.body.count + rest.body.count).toBeLessThanOrEqual(stored.length);

    expect((await check({ event: 'absence' })).status).toBe(200);
    expect((await check({ event: 'mark', condition: { dir: 'worse' } })).status).toBe(400);
    const other = await signIn(DEMO_LOGINS.otherParent);
    expect(
      (await other.post('/api/notifications/rules/check').send({ studentId: kid!.id, event: 'mark' })).status,
    ).toBe(404);
  });

  it('switches, changes and deletes only the person’s own rules', async () => {
    const parent = await signIn(DEMO_LOGINS.parent);
    const rules = (await parent.get('/api/notifications/settings')).body.rules as Rule[];
    const low = rules.find((r) => r.presetKey === 'mark.low')!;
    const off = await parent.patch(`/api/notifications/rules/${low.id}`).send({ enabled: false });
    expect(off.body).toMatchObject({ id: low.id, enabled: false });
    const changed = await parent
      .patch(`/api/notifications/rules/${low.id}`)
      .send({ condition: { dir: 'worse', value: 4 }, when: 'evening', subjects: [] });
    expect(changed.body).toMatchObject({ condition: { dir: 'worse', value: 4 }, when: 'evening' });
    expect((await parent.patch(`/api/notifications/rules/${low.id}`).send({ condition: { dir: 'band' } })).status).toBe(
      400,
    );

    const other = await signIn(DEMO_LOGINS.otherParent);
    expect((await other.patch(`/api/notifications/rules/${low.id}`).send({ enabled: true })).status).toBe(404);
    expect((await other.delete(`/api/notifications/rules/${low.id}`)).status).toBe(404);

    expect((await parent.delete(`/api/notifications/rules/${low.id}`)).status).toBe(204);
    const after = (await parent.get('/api/notifications/settings')).body.rules as Rule[];
    expect(after.some((r) => r.id === low.id)).toBe(false);
  });
});
