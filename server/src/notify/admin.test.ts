import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settle, testApp } from '../../test/app';
import { resetDb, testDb } from '../../test/db';
import { families, memberships, notifications, users } from '../db/schema';
import { createInternalApp } from '../runtime/internal';
import { DEMO_LOGINS, DEMO_PASSWORD, seedDemo } from '../seed/seed';
import { notifyAdmins, notifyHost, pushAdminNotices } from './admin';
import { configurePush } from './push';
import type { PushMessage, PushResult, PushTarget } from './push';

// The admins' notes by push (design.md 11): the collector's (a pause, a refused login, drift) and the host's (a failed
// update, a failed daily backup), outside quiet hours, one push per kind, and the host's only to the instance's first
// family.

const db = testDb();
// 12:00 in the demo school's zone (UTC+3)
const NOW = new Date('2026-10-15T09:00:00Z');
const at = (iso: string) => new Date(iso);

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

async function member(login: string) {
  const [row] = await db
    .select({ id: users.id, familyId: memberships.familyId })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(eq(users.login, login));
  await db.update(users).set({ locale: 'en' }).where(eq(users.id, row!.id));
  return row!;
}

async function withPhone(login: string, now: Date) {
  const agent = request.agent(testApp({ now: () => now }));
  expect((await agent.post('/api/auth/login').send({ login, password: DEMO_PASSWORD })).status).toBe(200);
  const name = login.split('@')[0]!;
  await agent.post('/api/push/subscription').send({
    endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
    keys: { p256dh: `p256dh-${name}`, auth: `auth-${name}` },
  });
}

const paused = (key: string, until: string) => ({
  eventKey: key,
  severity: 'warning' as const,
  title: 'notification.syncPaused.title',
  body: 'notification.syncPaused.body',
  params: { until },
});

describe('admin notices by push (notify/admin.ts)', () => {
  let sender: ReturnType<typeof fakeSender>;
  beforeEach(async () => {
    await resetDb(db);
    await seedDemo(db, { now: NOW });
    // the seed leaves a note of its own
    await db.delete(notifications);
    sender = fakeSender();
    configurePush(sender);
  });
  afterEach(async () => {
    configurePush(null);
    await settle();
  });

  it('a note waits for the end of quiet hours, goes once, with its time as the inbox writes it', async () => {
    const admin = await member(DEMO_LOGINS.parent);
    await withPhone(DEMO_LOGINS.parent, NOW);
    await notifyAdmins(db, admin.familyId, paused('sync:paused:a:1', '2026-10-15T08:40:00.000Z'));

    // 03:30 at school: quiet
    expect(await pushAdminNotices(db, at('2026-10-15T00:30:00Z'))).toBe(0);
    expect(sender.sent).toEqual([]);
    // 07:05: it goes, and opens the sync screen
    expect(await pushAdminNotices(db, at('2026-10-15T04:05:00Z'))).toBe(1);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]!.message).toMatchObject({
      title: 'The diary is not answering',
      body: 'Marksy will try again after October 15 at 11:40.',
      url: '/more/sync',
    });
    const [row] = await db.select().from(notifications);
    expect(row).toMatchObject({ channels: ['push'] });
    expect(row!.sentAt).not.toBeNull();
    // never twice
    expect(await pushAdminNotices(db, at('2026-10-15T04:10:00Z'))).toBe(0);
    expect(sender.sent).toHaveLength(1);
  });

  it('many notes of one kind are one push; a read note, a rule’s message and a day-old note send nothing', async () => {
    const admin = await member(DEMO_LOGINS.parent);
    await withPhone(DEMO_LOGINS.parent, NOW);
    for (const path of ['a', 'b', 'c'])
      await notifyAdmins(db, admin.familyId, {
        eventKey: `drift:demo:/x:unknown_field:${path}`,
        severity: 'info',
        title: 'notification.drift.title',
        body: 'notification.drift.body',
        params: { endpoint: '/x', kind: 'unknown_field', path },
      });
    await notifyAdmins(db, admin.familyId, paused('sync:paused:a:2', '2026-10-15T10:00:00.000Z'));
    await db.update(notifications).set({ readAt: NOW }).where(eq(notifications.eventKey, 'sync:paused:a:2'));
    // a rule's message is pushed when it is delivered, never here
    await db.insert(notifications).values({
      userId: admin.id,
      familyId: admin.familyId,
      eventKey: 'notify:mark:1',
      severity: 'info',
      title: 'notify.marks.title',
      params: { count: 1 },
    });
    // a note from two days ago stays in the inbox only
    await db.insert(notifications).values({
      userId: admin.id,
      familyId: admin.familyId,
      eventKey: 'sync:auth:a:old',
      severity: 'critical',
      title: 'notification.syncAuth.title',
      body: 'notification.syncAuth.body',
      createdAt: at('2026-10-13T09:00:00Z'),
    });

    expect(await pushAdminNotices(db, NOW)).toBe(1);
    expect(sender.sent.map((s) => s.message.title)).toEqual(['The diary changed its data format']);
    const drift = await db.select().from(notifications).where(eq(notifications.title, 'notification.drift.title'));
    expect(drift.every((n) => n.sentAt)).toBe(true);
    expect(await pushAdminNotices(db, NOW)).toBe(0);

    // an admin made a parent keeps the row, never the push
    await notifyAdmins(db, admin.familyId, paused('sync:paused:a:3', '2026-10-15T11:00:00.000Z'));
    await db.update(memberships).set({ role: 'parent' }).where(eq(memberships.userId, admin.id));
    sender.sent.length = 0;
    expect(await pushAdminNotices(db, NOW)).toBe(0);
    expect(sender.sent).toEqual([]);
  });

  it('a note about the host goes to the admins of the first family only', async () => {
    const first = await member(DEMO_LOGINS.parent);
    const other = await member(DEMO_LOGINS.otherParent);
    await db
      .update(families)
      .set({ createdAt: at('2026-01-01T00:00:00Z') })
      .where(eq(families.id, first.familyId));
    await db
      .update(families)
      .set({ createdAt: at('2026-06-01T00:00:00Z') })
      .where(eq(families.id, other.familyId));
    await withPhone(DEMO_LOGINS.parent, NOW);
    await withPhone(DEMO_LOGINS.otherParent, NOW);

    const backup = {
      eventKey: 'host:backup:2026-10-15',
      severity: 'warning' as const,
      title: 'notification.backupFailed.title',
      body: 'notification.backupFailed.body',
    };
    expect(await notifyHost(db, backup)).toBe(1);
    // the hourly tries of one day say it once
    expect(await notifyHost(db, backup)).toBe(0);
    const rows = await db.select().from(notifications);
    expect(rows.map((r) => [r.userId, r.familyId, r.link])).toEqual([[first.id, first.familyId, '/more']]);

    await pushAdminNotices(db, NOW);
    expect(sender.sent.map((s) => [s.target.endpoint.split('/').at(-1), s.message.title])).toEqual([
      ['parent', 'The daily backup failed'],
    ]);
  });

  it('the updater’s word through the internal port: once per version and outcome, never without the token', async () => {
    const first = await member(DEMO_LOGINS.parent);
    const other = await member(DEMO_LOGINS.otherParent);
    await db
      .update(families)
      .set({ createdAt: at('2026-01-01T00:00:00Z') })
      .where(eq(families.id, first.familyId));
    await db
      .update(families)
      .set({ createdAt: at('2026-06-01T00:00:00Z') })
      .where(eq(families.id, other.familyId));
    const token = 'x'.repeat(40);
    const app = createInternalApp({ db, token, syncEnv: true });
    const alert = (body: unknown, auth = `Bearer ${token}`) =>
      request(app)
        .post('/internal/alert')
        .set('Authorization', auth)
        .send(body as object);

    const body = { kind: 'update', from: '1.12.0', to: '1.13.0', outcome: 'rolled_back' };
    expect((await alert(body, 'Bearer wrong')).status).toBe(401);
    for (const bad of [
      { ...body, kind: 'backup' },
      { ...body, outcome: 'updated' },
      { ...body, to: '1.13.0; drop table' },
      { ...body, from: undefined },
      // names of the object's prototype are not outcomes
      { ...body, outcome: 'constructor' },
      { ...body, outcome: '__proto__' },
    ])
      expect((await alert(bad)).status).toBe(400);
    expect((await alert(body)).body).toEqual({ sent: 1 });
    expect((await alert(body)).body).toEqual({ sent: 0 });
    expect((await alert({ ...body, outcome: 'refused_signature' })).body).toEqual({ sent: 1 });
    // a digest channel names its target by tag and digest
    expect((await alert({ ...body, from: 'edge@0123456789ab', to: 'edge@ba9876543210' })).body).toEqual({ sent: 1 });
    await db.delete(notifications).where(eq(notifications.eventKey, 'host:update:edge@ba9876543210:rolled_back'));

    const rows = await db.select().from(notifications).where(eq(notifications.userId, first.id));
    expect(rows.map((r) => [r.title, r.body, r.severity, r.params]).sort()).toEqual([
      [
        'notification.updateFailed.title',
        'notification.updateFailed.rolledBack',
        'warning',
        { from: '1.12.0', to: '1.13.0' },
      ],
      [
        'notification.updateFailed.title',
        'notification.updateFailed.signature',
        'critical',
        { from: '1.12.0', to: '1.13.0' },
      ],
    ]);
    expect(await db.select().from(notifications).where(eq(notifications.userId, other.id))).toEqual([]);
  });
});
