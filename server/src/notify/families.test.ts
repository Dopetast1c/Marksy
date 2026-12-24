import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import {
  alertRules,
  familyStudents,
  markEvents,
  marks,
  memberships,
  notificationQueue,
  notifications,
  subjects,
  users,
} from '../db/schema';
import { DEMO_LOGINS, DEMO_PASSWORD, demoStudents, seedDemo } from '../seed/seed';
import { deliverDue, queueFound } from './engine';
import { configurePush } from './push';
import type { PushMessage, PushResult, PushTarget } from './push';

// A child two families follow (build-plan M9, "Done when"; design.md 7.1, 11): an event about the child is matched
// against each family's own rules only, lands in each family's own inbox, and each person's push carries their own
// row, never the other family's.

const db = testDb();
const NOW = new Date('2026-10-15T09:00:00Z'); // a Thursday, 12:00 at school
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);

async function userOf(login: string) {
  const [row] = await db
    .select({ id: users.id, familyId: memberships.familyId })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(eq(users.login, login));
  await db.update(users).set({ locale: 'en' }).where(eq(users.id, row!.id));
  return row!;
}

function fakeSender() {
  const sent: { target: PushTarget; message: PushMessage }[] = [];
  return {
    sent,
    publicKey: 'BPublicKeyForTests',
    send: async (target: PushTarget, message: PushMessage): Promise<PushResult> => {
      sent.push({ target, message });
      return 'sent';
    },
  };
}

async function withPhone(login: string) {
  const agent = request.agent(testApp({ now: () => NOW }));
  expect((await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD })).status).toBe(200);
  const name = login.split('@')[0]!;
  await agent.post('/api/push/subscription').send({
    endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
    keys: { p256dh: `p256dh-${name}`, auth: `auth-${name}` },
  });
}

async function newMark(studentId: string, n: number, at: Date) {
  const [subject] = await db.select().from(subjects).where(eq(subjects.studentId, studentId)).limit(1);
  const [mark] = await db
    .insert(marks)
    .values({
      studentId,
      providerId: subject!.providerId,
      externalId: `shared-${n}`,
      date: '2026-10-15',
      subjectId: subject!.id,
      raw: '5',
      kind: 'numeric',
      values: [5],
      firstSeenAt: at,
    })
    .returning();
  await db.insert(markEvents).values({ studentId, markId: mark!.id, kind: 'new', createdAt: at });
  return mark!;
}

describe('a child two families follow (design.md 7.1, 11)', () => {
  let sender: ReturnType<typeof fakeSender>;
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    const kids = await demoStudents(db);
    await queueFound(
      db,
      kids.map((k) => k.id),
      NOW,
    );
    await db.delete(notificationQueue);
    await db.delete(notifications);
    sender = fakeSender();
    configurePush(sender);
  });
  afterEach(async () => {
    configurePush(null);
    await settle();
  });

  it('each family is told by its own rules, in its own inbox, and each person’s push is their own', async () => {
    const mama = await userOf(DEMO_LOGINS.parent);
    const papa = await userOf(DEMO_LOGINS.otherParent);
    expect(papa.familyId).not.toBe(mama.familyId);
    const [link] = await db
      .select({ studentId: familyStudents.studentId })
      .from(familyStudents)
      .where(eq(familyStudents.familyId, papa.familyId));
    const shared = link!.studentId;
    // both families follow the child
    expect(
      await db
        .select()
        .from(familyStudents)
        .where(and(eq(familyStudents.studentId, shared), eq(familyStudents.familyId, mama.familyId))),
    ).toHaveLength(1);
    await withPhone(DEMO_LOGINS.parent);
    await withPhone(DEMO_LOGINS.otherParent);

    // every rule off; the second family alone asks for any mark of the child at once
    await db.update(alertRules).set({ enabled: false });
    const anyMark = (userId: string, familyId: string) =>
      db.insert(alertRules).values({ userId, familyId, studentId: shared, event: 'mark', condition: {}, when: 'now' });
    await anyMark(papa.id, papa.familyId);

    const first = await newMark(shared, 1, later(5));
    await queueFound(db, [shared], later(10));
    await deliverDue(db, later(10));
    const rows = await db.select().from(notifications);
    // the first family's rules said nothing: it has nothing, in the inbox or by push
    expect(rows.map((r) => [r.userId, r.familyId, r.studentId])).toEqual([[papa.id, papa.familyId, shared]]);
    expect(rows[0]!.facts).toEqual([`mark:${first.id}`]);
    expect(sender.sent.map((s) => s.target.endpoint.split('/').at(-1))).toEqual(['parent2']);

    // now the first family asks too: a new mark reaches each, once, in each one's own family
    await anyMark(mama.id, mama.familyId);
    sender.sent.length = 0;
    await db.delete(notifications);
    await newMark(shared, 2, later(20));
    await queueFound(db, [shared], later(25));
    await deliverDue(db, later(25));
    const both = await db.select().from(notifications);
    expect(both.map((r) => [r.userId, r.familyId]).sort()).toEqual(
      [
        [mama.id, mama.familyId],
        [papa.id, papa.familyId],
      ].sort(),
    );
    expect(sender.sent.map((s) => s.target.endpoint.split('/').at(-1)).sort()).toEqual(['parent', 'parent2']);
    // each push opens the child's marks; neither names anyone of the other family
    for (const s of sender.sent) {
      expect(s.message.url).toBe(`/s/${shared}/marks`);
      expect(JSON.stringify(s.message)).not.toMatch(/Мама|Папа|parent/);
    }
  });
});
