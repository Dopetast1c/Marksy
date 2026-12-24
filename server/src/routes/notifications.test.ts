import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { memberships, notifications, users } from '../db/schema';
import { DEMO_LOGINS, DEMO_PASSWORD, demoStudents, seedDemo } from '../seed/seed';

const db = testDb();
const NOW = new Date('2026-10-15T16:12:00Z');
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

type Agent = ReturnType<typeof request.agent>;

async function signIn(login: string): Promise<Agent> {
  const agent = request.agent(testApp({ now: () => NOW }));
  expect((await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD })).status).toBe(200);
  return agent;
}

async function userOf(login: string) {
  const [row] = await db
    .select({ id: users.id, familyId: memberships.familyId })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(eq(users.login, login));
  return row!;
}

async function note(user: { id: string; familyId: string }, key: string, studentId: string | null, min: number) {
  const [row] = await db
    .insert(notifications)
    .values({
      userId: user.id,
      familyId: user.familyId,
      studentId,
      eventKey: key,
      severity: 'info',
      title: 'notify.test.title',
      params: { value: 3 },
      link: '/sync',
      channels: ['push'],
      createdAt: at(min),
    })
    .returning();
  return row!;
}

describe('the inbox (design.md 5.2b, 11)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    // the seed's own admin notices aside: each test writes what it reads
    await db.delete(notifications);
  });
  afterEach(settle);

  it('lists the person’s own rows newest first, with the unread count, and pages back', async () => {
    const parent = await userOf(DEMO_LOGINS.parent);
    const [kid] = await demoStudents(db);
    for (let i = 0; i < 5; i++) await note(parent, `n${i}`, i % 2 ? kid!.id : null, -i * 10);
    const agent = await signIn(DEMO_LOGINS.parent);
    const first = await agent.get('/api/notifications?limit=3');
    expect(first.status).toBe(200);
    expect(first.body.items.map((n: { title: string; at: string }) => n.at)).toEqual(
      [0, -10, -20].map((m) => at(m).toISOString()),
    );
    expect(first.body).toMatchObject({ unread: 5, more: true });
    expect(first.body.items[0]).toMatchObject({ title: 'notify.test.title', params: { value: 3 }, channels: ['push'] });
    const next = await agent.get(`/api/notifications?limit=3&before=${encodeURIComponent(at(-20).toISOString())}`);
    expect(next.body.items).toHaveLength(2);
    expect(next.body.more).toBe(false);
    expect((await agent.get('/api/notifications/unread')).body).toEqual({ unread: 5 });
  });

  it('reading one and reading all; another person’s row is not found', async () => {
    const parent = await userOf(DEMO_LOGINS.parent);
    const other = await userOf(DEMO_LOGINS.otherParent);
    const a = await note(parent, 'a', null, 0);
    await note(parent, 'b', null, -1);
    const theirs = await note(other, 'c', null, 0);
    const agent = await signIn(DEMO_LOGINS.parent);
    expect((await agent.post(`/api/notifications/${a.id}/read`)).status).toBe(204);
    // twice is fine
    expect((await agent.post(`/api/notifications/${a.id}/read`)).status).toBe(204);
    expect((await agent.get('/api/notifications/unread')).body).toEqual({ unread: 1 });
    expect((await agent.post(`/api/notifications/${theirs.id}/read`)).status).toBe(404);
    expect((await agent.post('/api/notifications/read-all')).status).toBe(204);
    expect((await agent.get('/api/notifications/unread')).body).toEqual({ unread: 0 });
    // the other family's row stays unread
    const [row] = await db.select().from(notifications).where(eq(notifications.id, theirs.id));
    expect(row!.readAt).toBeNull();
  });

  it('a child shared by two families: each family sees only its own rows about the child', async () => {
    const parent = await userOf(DEMO_LOGINS.parent);
    const other = await userOf(DEMO_LOGINS.otherParent);
    const otherAgent = await signIn(DEMO_LOGINS.otherParent);
    const shared = (await otherAgent.get('/api/auth/me')).body.students[0].id as string;
    await note(parent, 'mine', shared, 0);
    await note(other, 'theirs', shared, 0);
    const mine = await (await signIn(DEMO_LOGINS.parent)).get('/api/notifications');
    const theirs = await otherAgent.get('/api/notifications');
    expect(mine.body.items).toHaveLength(1);
    expect(theirs.body.items).toHaveLength(1);
    expect(mine.body.items[0].id).not.toBe(theirs.body.items[0].id);
    expect(mine.body.unread).toBe(1);
  });

  it('a row about a child the person does not see is not shown (a student sees only themselves)', async () => {
    const student = await userOf(DEMO_LOGINS.student);
    const agent = await signIn(DEMO_LOGINS.student);
    const self = (await agent.get('/api/auth/me')).body.students.map((s: { id: string }) => s.id) as string[];
    const sibling = (await demoStudents(db)).find((k) => !self.includes(k.id))!;
    await note(student, 'own', self[0]!, 0);
    const hidden = await note(student, 'sibling', sibling.id, -1);
    const res = await agent.get('/api/notifications');
    expect(res.body.items.map((n: { id: string }) => n.id)).not.toContain(hidden.id);
    expect(res.body.unread).toBe(1);
    expect((await agent.post(`/api/notifications/${hidden.id}/read`)).status).toBe(404);
  });

  it('"came in" on Attention: the row of a fact the reader was notified about, for that reader only', async () => {
    type Row = { kind: string; facts: { mark?: { id: string } }; sent?: { at: string; channels: string[] } | null };
    const parent = await userOf(DEMO_LOGINS.parent);
    const student = await userOf(DEMO_LOGINS.student);
    const elsewhere = await userOf(DEMO_LOGINS.otherParent);
    expect(elsewhere.familyId).not.toBe(parent.familyId);
    const mama = await signIn(DEMO_LOGINS.parent);
    const self = await signIn(DEMO_LOGINS.student);
    // the student's own child, whom the parent sees too
    const kid = (await self.get('/api/auth/me')).body.students[0].id as string;
    const list = async (agent: Agent) =>
      (await agent.get(`/api/students/${kid}/events?period=year`)).body.items as Row[];
    const low = (await list(mama)).find((e) => e.kind === 'low_mark');
    expect(low).toBeDefined();
    expect(low!.sent).toBeNull();
    const fact = `mark:${low!.facts.mark!.id}`;
    const told = async (who: { id: string }, familyId: string, min: number, channels: string[]) => {
      const [row] = await db
        .insert(notifications)
        .values({
          userId: who.id,
          familyId,
          studentId: kid,
          eventKey: `notify:${who.id}:${familyId}`,
          facts: [fact],
          severity: 'warning',
          title: 'notify.marks.title',
          channels,
          createdAt: at(min),
        })
        .returning();
      return row!;
    };
    const sentOf = (rows: Row[]) =>
      rows.find((e) => e.kind === 'low_mark' && e.facts.mark?.id === low!.facts.mark!.id)!;

    // the student was told, and the parent was told in another family: neither is the parent's here
    const theirs = await told(student, student.familyId, -3, []);
    await told(parent, elsewhere.familyId, -1, ['push']);
    expect(sentOf(await list(mama)).sent).toBeNull();
    // the parent's own message in this family
    const mine = await told(parent, parent.familyId, -5, ['push']);
    const rows = await list(mama);
    expect(sentOf(rows).sent).toEqual({ at: mine.createdAt.toISOString(), channels: ['push'] });
    expect(rows.filter((e) => e.sent)).toHaveLength(1);
    // and the student sees only their own
    expect(sentOf(await list(self)).sent).toEqual({ at: theirs.createdAt.toISOString(), channels: [] });
  });

  it('needs a session', async () => {
    expect((await request(testApp({ now: () => NOW })).get('/api/notifications')).status).toBe(401);
  });
});
