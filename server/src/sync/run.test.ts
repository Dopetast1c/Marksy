import { demoFullTransport } from '@marksy/registry';
import { eq, isNull } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb, testDb } from '../../test/db';
import { createAccount, TEST_CREDENTIALS_KEY } from '../../test/factories';
import { diaryAccounts, lessons, memberships, notifications, syncCoverage, syncRuns, users } from '../db/schema';
import { readSyncConfig } from './config';
import type { SyncConfig } from './config';
import { runSync } from './run';
import type { RunSyncOptions } from './run';
import type { Trigger } from './plan';

const db = testDb();
/** A moment in school-local time (demo-full: Europe/Minsk, UTC+3) */
const at = (local: string) => new Date(`${local.replace(' ', 'T')}:00+03:00`);
const unavailable = async () => ({ status: 503, headers: {}, text: '' });

async function setup() {
  const { family, account } = await createAccount(db, 'demo-full');
  const [admin] = await db
    .insert(users)
    .values({ login: 'admin@example.com', displayName: 'Admin', passwordHash: 'x' })
    .returning();
  await db.insert(memberships).values({ userId: admin!.id, familyId: family.id, role: 'admin' });
  return account;
}

function sync(
  accountId: string,
  nowLocal: string,
  over: Omit<Partial<RunSyncOptions>, 'config'> & { config?: Partial<SyncConfig> } = {},
) {
  const { config, ...rest } = over;
  return runSync({
    db,
    accountId,
    trigger: 'schedule' as Trigger,
    config: { ...readSyncConfig({}), ...config },
    now: () => at(nowLocal),
    transport: demoFullTransport(),
    sleep: async () => undefined,
    online: async () => true,
    credentialsKey: TEST_CREDENTIALS_KEY,
    ...rest,
  });
}

const account = async (id: string) => (await db.select().from(diaryAccounts).where(eq(diaryAccounts.id, id)))[0]!;
const runs = () => db.select().from(syncRuns).orderBy(syncRuns.startedAt);

describe('runSync', () => {
  beforeEach(() => resetDb(db));

  it('a new account backfills at once and records the run', async () => {
    const a = await setup();
    const r = await sync(a.id, '2025-09-17 22:00');
    expect(r).toMatchObject({ outcome: 'ran', status: 'success' });
    const [run] = await runs();
    expect(run).toMatchObject({ kind: 'backfill', trigger: 'schedule', status: 'success' });
    // the child with marks: the current, the next and the previous week; the child without marks (noMarks): the
    // current one only, the previous comes as backfill
    expect(run!.scope.sets).toMatchObject({ standing: 4, backfill: 3 });
    expect(await account(a.id)).toMatchObject({ lastSuccessAt: at('2025-09-17 22:00'), consecutiveFailures: 0 });
  });

  it('never logs in twice within the interval; a manual try leaves a skipped row', async () => {
    const a = await setup();
    await sync(a.id, '2025-09-17 10:00');
    expect(await sync(a.id, '2025-09-17 10:30')).toMatchObject({
      outcome: 'skipped',
      decision: { reason: 'interval' },
    });
    expect(await runs()).toHaveLength(1);
    const manual = await sync(a.id, '2025-09-17 10:30', { trigger: 'user:someone' });
    expect(manual).toMatchObject({ outcome: 'skipped', runId: expect.any(String) });
    expect((await runs()).map((r) => r.status)).toEqual(['success', 'skipped_interval']);
  });

  it("the development interval of a manual run never shortens the scheduler's", async () => {
    const a = await setup();
    await sync(a.id, '2025-09-17 10:00');
    const dev = { manualLoginIntervalMinutes: 10 };
    expect(await sync(a.id, '2025-09-17 10:15', { ...dev })).toMatchObject({ decision: { reason: 'interval' } });
    expect(await sync(a.id, '2025-09-17 10:15', { ...dev, trigger: 'cli-claude' })).toMatchObject({ outcome: 'ran' });
  });

  it('offline: recorded, nothing counted, no login', async () => {
    const a = await setup();
    const r = await sync(a.id, '2025-09-17 10:00', { online: async () => false });
    expect(r.outcome).toBe('offline');
    expect(await account(a.id)).toMatchObject({ lastAttemptAt: null, consecutiveFailures: 0, pausedUntil: null });
    expect((await runs())[0]).toMatchObject({ status: 'skipped_offline', errorClass: 'offline' });
    // and the next check waits for the retry interval
    expect(await sync(a.id, '2025-09-17 10:05')).toMatchObject({ decision: { reason: 'offline_retry' } });
  });

  it('pauses after three failures, tells the admin once, doubles the pause after it', async () => {
    const a = await setup();
    // Tuesday 16 Sep: p-1 has lessons 1 and 2, so with the bells of the first run the day's window is 07:30-11:40
    await sync(a.id, '2025-09-16 08:30'); // a first success, so later runs are ordinary
    const fail = { transport: unavailable };
    for (const t of ['2025-09-16 09:55', '2025-09-16 11:20', '2025-09-18 08:40']) {
      expect(await sync(a.id, t, fail)).toMatchObject({
        outcome: 'ran',
        status: 'failed',
        errorClass: 'provider_unavailable',
      });
    }
    expect(await account(a.id)).toMatchObject({
      consecutiveFailures: 3,
      pauseHours: 24,
      pausedUntil: at('2025-09-19 08:40'),
    });
    // the collector's own notices; what the rules sent about the marks it found is the engine's (notify/engine.test.ts)
    const notices = () => db.select().from(notifications).where(isNull(notifications.ruleId));
    const notes = await notices();
    expect(notes).toEqual([
      expect.objectContaining({
        title: 'notification.syncPaused.title',
        params: { until: at('2025-09-19 08:40').toISOString() },
      }),
    ]);

    expect(await sync(a.id, '2025-09-19 08:00', fail)).toMatchObject({ decision: { reason: 'paused' } });
    // the first run after the pause fails again: 48 hours, and no second notice
    await sync(a.id, '2025-09-19 08:50', fail);
    expect(await account(a.id)).toMatchObject({ pauseHours: 48, pausedUntil: at('2025-09-21 08:50') });
    expect(await notices()).toHaveLength(1);
    // one success resets everything
    await sync(a.id, '2025-09-21 09:00');
    expect(await account(a.id)).toMatchObject({ consecutiveFailures: 0, pausedUntil: null, pauseHours: null });
  });

  it('a refused login stops the account until the credentials change; never retried', async () => {
    const a = await setup();
    const r = await sync(a.id, '2025-09-17 10:00', {
      transport: async () => ({ status: 401, headers: {}, text: '{}' }),
    });
    expect(r).toMatchObject({ status: 'failed', errorClass: 'auth' });
    expect(await account(a.id)).toMatchObject({ status: 'auth_failed', requiresAction: 'auth' });
    expect((await db.select().from(notifications))[0]).toMatchObject({ title: 'notification.syncAuth.title' });
    expect(await sync(a.id, '2025-09-18 10:00', { trigger: 'cli' })).toMatchObject({
      decision: { reason: 'requires_action' },
    });
  });

  it('an ordinary school-day run is the login and the current week of the children due now', async () => {
    const a = await setup();
    // Tuesday 16 Sep: the first run of the day reads everything
    await sync(a.id, '2025-09-16 08:30');
    // an hour later: the child with marks is due (hourly), the child without marks only after the lessons; the
    // account, the calendar, the subjects and the neighbouring weeks were read today already
    const r = await sync(a.id, '2025-09-16 09:50');
    expect(r).toMatchObject({ outcome: 'ran', status: 'success', requests: 2 });
    const [, second] = await runs();
    expect(second!.kind).toBe('scheduled');
    expect(second!.scope.student_ids).toHaveLength(1);
    expect(second!.scope.sets).toEqual({ standing: 1 });
    // the button reads every child, as their settings ask: the login and each child's current week
    expect(await sync(a.id, '2025-09-16 11:00', { trigger: 'user:someone' })).toMatchObject({ requests: 3 });
    expect((await runs())[2]!.scope.student_ids).toHaveLength(2);
  });

  it('catches up a long backlog over several runs, freshest weeks first', async () => {
    const a = await setup();
    const cap = { config: { maxRequestsPerRun: 8 } };
    // the first run reads the account, each child's calendar and subjects (5 with the login): room for two weeks
    await sync(a.id, '2025-10-15 15:00', cap);
    const weeks = async () => (await db.select().from(syncCoverage)).map((c) => c.weekStart);
    expect(new Set(await weeks())).toEqual(new Set(['2025-10-13', '2025-10-20']));
    // an hour later, outside the window: a catch-up takes the newest missing weeks
    expect(await sync(a.id, '2025-10-15 16:01', cap)).toMatchObject({ status: 'success' });
    expect((await runs())[1]!.kind).toBe('catchup');
    const after2 = new Set(await weeks());
    expect(after2.has('2025-10-06')).toBe(true);
    expect(after2.has('2025-09-01')).toBe(false);
    // the school details still waiting take their share until they are in; then a run is the login and the weeks
    for (const t of ['2025-10-15 17:02', '2025-10-15 18:03', '2025-10-15 19:04', '2025-10-15 20:05'])
      await sync(a.id, t, cap);
    // the seven school weeks so far and the next one of the child with marks, the seven of the child without
    expect(await weeks()).toHaveLength(15);
    // nothing left: the next evening tick does nothing
    expect(await sync(a.id, '2025-10-15 21:06', cap)).toMatchObject({ decision: { reason: 'outside_window' } });
  });

  it('a Friday run stores the next week: Monday’s lessons and homework are there for the weekend', async () => {
    const a = await setup();
    // Thursday evening: the first run reads the year so far
    await sync(a.id, '2025-09-11 22:00');
    // Friday, in the school day: a scheduled run, the next week (15 September) among its standing weeks
    expect(await sync(a.id, '2025-09-12 10:30')).toMatchObject({ outcome: 'ran', status: 'success' });
    const friday = (await runs())[1]!;
    expect(friday.kind).toBe('scheduled');
    const covered = (await db.select().from(syncCoverage)).map((c) => c.weekStart);
    expect(covered).toContain('2025-09-15');
    const monday = await db.select().from(lessons).where(eq(lessons.date, '2025-09-15'));
    expect(monday.length).toBeGreaterThan(0);
    expect(monday.some((l) => l.homework)).toBe(true);
  });

  it('the autumn holidays: the week school starts again is read before it, in one run of the holidays', async () => {
    const a = await setup();
    // Thursday 23 October: the last read before the holidays (26 October to 2 November); Saturday's runs never came
    await sync(a.id, '2025-10-23 22:00');
    for (let d = 26; d <= 33; d++) {
      const day = d <= 31 ? `2025-10-${d}` : `2025-11-0${d - 31}`;
      for (const t of ['07:00', '10:00', '12:30', '23:00']) await sync(a.id, `${day} ${t}`);
    }
    const ahead = (await runs()).filter((r) => r.kind === 'ahead');
    expect(ahead).toHaveLength(1);
    expect(ahead[0]).toMatchObject({ status: 'success', startedAt: at('2025-10-26 10:00') });
    const nov3 = (await db.select().from(syncCoverage)).filter((c) => c.weekStart === '2025-11-03');
    expect(nov3.length).toBeGreaterThan(0);
    expect(nov3.every((c) => c.verifiedAt >= at('2025-10-26 10:00') && c.verifiedAt < at('2025-11-03 00:00'))).toBe(
      true,
    );
  });

  it('a failed run of the holidays is not tried again until school starts', async () => {
    const a = await setup();
    await sync(a.id, '2025-10-23 22:00');
    expect(await sync(a.id, '2025-10-26 10:00', { transport: unavailable })).toMatchObject({ status: 'failed' });
    for (const day of ['2025-10-27', '2025-10-29', '2025-11-01']) await sync(a.id, `${day} 10:00`);
    expect((await runs()).filter((r) => r.kind === 'ahead')).toHaveLength(1);
  });

  it('two ticks never run one account at once', async () => {
    const a = await setup();
    const [x, y] = await Promise.all([sync(a.id, '2025-09-17 10:00'), sync(a.id, '2025-09-17 10:00')]);
    expect([x.outcome, y.outcome].sort()).toEqual(['locked', 'ran']);
  });
});
