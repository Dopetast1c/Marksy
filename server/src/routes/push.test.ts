import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import {
  alertRules,
  behaviourEvents,
  markEvents,
  marks,
  memberships,
  notificationChannels,
  notifications,
  subjects,
  users,
} from '../db/schema';
import { deliverDue, pushOut, queueFound } from '../notify/engine';
import { configurePush } from '../notify/push';
import type { PushMessage, PushResult, PushTarget } from '../notify/push';
import { DEMO_LOGINS, DEMO_PASSWORD, demoStudents, seedDemo } from '../seed/seed';
import { studentScale } from '../students/scale';

const db = testDb();
const NOW = new Date('2026-10-15T09:00:00Z');
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);

type Agent = ReturnType<typeof request.agent>;

async function signIn(login: string): Promise<Agent> {
  const agent = request.agent(testApp({ now: () => NOW }));
  expect((await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD })).status).toBe(200);
  return agent;
}

/** A push service that keeps what it was given; a device named "gone" has dropped its subscription */
function fakeSender() {
  const sent: { target: PushTarget; message: PushMessage }[] = [];
  return {
    sent,
    publicKey: 'BPublicKeyForTests',
    send: async (target: PushTarget, message: PushMessage): Promise<PushResult> => {
      if (target.endpoint.endsWith('/gone')) return 'gone';
      sent.push({ target, message });
      return 'sent';
    },
  };
}

const device = (name: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
  keys: { p256dh: `p256dh-${name}`, auth: `auth-${name}` },
});

async function userId(login: string) {
  const [row] = await db
    .select({ id: users.id, familyId: memberships.familyId })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(eq(users.login, login));
  return row!;
}

describe('push on this device (design.md 11)', () => {
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
  });
  afterEach(async () => {
    configurePush(null);
    await settle();
  });

  it('the public key, or null when push is not set up on this server', async () => {
    const parent = await signIn(DEMO_LOGINS.parent);
    expect((await parent.get('/api/push/config')).body).toEqual({ publicKey: null });
    configurePush(fakeSender());
    expect((await parent.get('/api/push/config')).body).toEqual({ publicKey: 'BPublicKeyForTests' });
    expect((await request(testApp()).get('/api/push/config')).status).toBe(401);
  });

  it('a device belongs to the one person signed in on it; off takes only one’s own', async () => {
    const parent = await signIn(DEMO_LOGINS.parent);
    const kid = await signIn(DEMO_LOGINS.student);
    expect((await parent.post('/api/push/subscription').send(device('tablet'))).status).toBe(204);
    expect((await parent.post('/api/push/subscription').send(device('phone'))).status).toBe(204);
    // the child signs in on the family tablet: it is theirs now, never both
    expect((await kid.post('/api/push/subscription').send(device('tablet'))).status).toBe(204);
    const rows = await db.select().from(notificationChannels);
    const owner = (name: string) =>
      rows.filter((r) => (r.config as { endpoint: string }).endpoint.endsWith(`/${name}`)).map((r) => r.userId);
    const p = await userId(DEMO_LOGINS.parent);
    const k = await userId(DEMO_LOGINS.student);
    expect(owner('tablet')).toEqual([k.id]);
    expect(owner('phone')).toEqual([p.id]);

    // another device's address is not taken: the keys must be the same
    expect(
      (await kid.post('/api/push/subscription').send({ ...device('phone'), keys: device('mine').keys })).status,
    ).toBe(409);
    // the child cannot take the parent's phone off
    await kid.post('/api/push/subscription/remove').send({ endpoint: device('phone').endpoint });
    expect(await db.select().from(notificationChannels).where(eq(notificationChannels.userId, p.id))).toHaveLength(1);
    await parent.post('/api/push/subscription/remove').send({ endpoint: device('phone').endpoint });
    expect(await db.select().from(notificationChannels).where(eq(notificationChannels.userId, p.id))).toEqual([]);

    // only a browser's push service: never plain http, the home network, another port or another host
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/x',
      'https://192.168.1.1/x',
      'https://postgres:5432/x',
      'https://fcm.googleapis.com:8443/x',
      // a user name in the address
      Object.assign(new URL('https://fcm.googleapis.com/x'), { username: 'user' }).href,
      'https://fcm.googleapis.com.example.org/x',
      'https://a.example/x',
    ])
      expect((await parent.post('/api/push/subscription').send({ ...device('x'), endpoint })).status).toBe(400);
    for (const endpoint of [
      'https://updates.push.services.mozilla.com/wpush/v2/x',
      'https://web.push.apple.com/x',
      'https://wns2-db5p.notify.windows.com/w/?token=x',
    ])
      expect((await parent.post('/api/push/subscription').send({ ...device('x'), endpoint })).status).toBe(204);
  });

  it('nothing goes to a device once the session it was turned on in has ended', async () => {
    const sender = fakeSender();
    configurePush(sender);
    const parent = await signIn(DEMO_LOGINS.parent);
    await parent.post('/api/push/subscription').send(device('tablet'));
    const p = await userId(DEMO_LOGINS.parent);
    const [row] = await db
      .insert(notifications)
      .values({
        userId: p.id,
        familyId: p.familyId,
        eventKey: 'test',
        severity: 'ok',
        title: 'notify.marks.title',
        params: { count: 1 },
      })
      .returning();
    await pushOut(db, row!, [], NOW);
    expect(sender.sent).toHaveLength(1);
    sender.sent.length = 0;
    expect((await parent.post('/api/auth/logout')).status).toBe(204);
    await pushOut(db, row!, [], NOW);
    expect(sender.sent).toEqual([]);
    // the device of the ended session is forgotten
    expect(await db.select().from(notificationChannels).where(eq(notificationChannels.userId, p.id))).toEqual([]);
  });

  it('a delivered row goes to the person’s devices in their language, with the child’s name; a dropped device goes', async () => {
    const sender = fakeSender();
    configurePush(sender);
    const parent = await signIn(DEMO_LOGINS.parent);
    await parent.post('/api/push/subscription').send(device('phone'));
    await parent.post('/api/push/subscription').send(device('gone'));
    const p = await userId(DEMO_LOGINS.parent);
    await db.update(users).set({ locale: 'en' }).where(eq(users.id, p.id));

    // what the seed left is looked at first
    const kids = await demoStudents(db);
    await queueFound(
      db,
      kids.map((k) => k.id),
      NOW,
    );
    await deliverDue(db, NOW);
    sender.sent.length = 0;
    await db.delete(notifications);

    let kid = kids[0]!;
    for (const k of kids) if ((await studentScale(db, k.id))?.id === 'by-10') kid = k;
    await db
      .update(alertRules)
      .set({ enabled: true, when: 'now' })
      .where(and(eq(alertRules.userId, p.id), eq(alertRules.studentId, kid.id), eq(alertRules.presetKey, 'mark.low')));
    const [subject] = await db.select().from(subjects).where(eq(subjects.studentId, kid.id)).limit(1);
    const [mark] = await db
      .insert(marks)
      .values({
        studentId: kid.id,
        providerId: subject!.providerId,
        externalId: 'test-push',
        date: '2026-10-15',
        subjectId: subject!.id,
        raw: '2',
        kind: 'numeric',
        values: [2],
        firstSeenAt: later(5),
      })
      .returning();
    await db.insert(markEvents).values({ studentId: kid.id, markId: mark!.id, kind: 'new', createdAt: later(5) });
    await queueFound(db, [kid.id], later(10));
    await deliverDue(db, later(10));

    const mine = sender.sent.filter((s) => s.target.endpoint.endsWith('/phone'));
    expect(mine).toHaveLength(1);
    const { message } = mine[0]!;
    expect(message.title).toMatch(/· 1 new mark$/);
    expect(message.body).toBe(`${subject!.name} 2`);
    expect(message.url).toBe(`/s/${kid.id}/marks`);
    // the dropped device is removed; the row says it went by push
    const left = await db.select().from(notificationChannels).where(eq(notificationChannels.userId, p.id));
    expect(left.map((c) => (c.config as { endpoint: string }).endpoint)).toEqual([device('phone').endpoint]);
    const [row] = await db.select().from(notifications).where(eq(notifications.userId, p.id));
    expect(row?.channels).toEqual(['push']);

    // a teacher's comment: the push carries it as the inbox does, word for word
    sender.sent.length = 0;
    await db.insert(alertRules).values({
      userId: p.id,
      familyId: p.familyId,
      studentId: kid.id,
      event: 'comment',
      scope: { students: kid.id, subjects: [] },
    });
    await db.insert(behaviourEvents).values({
      studentId: kid.id,
      providerId: subject!.providerId,
      subjectId: subject!.id,
      externalId: 'test-push-comment',
      date: '2026-10-15',
      polarity: 'neutral',
      category: 'lesson_comment',
      comment: 'Read chapter two',
      firstSeenAt: later(15),
    });
    await queueFound(db, [kid.id], later(20));
    await deliverDue(db, later(20));
    const comment = sender.sent.find((s) => s.target.endpoint.endsWith('/phone'))!.message;
    expect(comment.body).toBe(`${subject!.name}: Read chapter two`);
  });
});
