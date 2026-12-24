import { getProvider } from '@marksy/registry';
import { and, asc, desc, eq, gte, inArray, isNull, like, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import { diaryAccounts, families, memberships, notifications, users } from '../db/schema';
import { outOfQuiet, pushOut, quietHoursOf } from './engine';

// Notes for the family's admins (docs/design.md 10.3, 10.4, 11): from the collector (a pause, a login the diary
// refused, a new kind of drift, another family following a child) and from the host (a failed automatic update, a
// failed daily backup). They land in the inbox (notifications) as i18n keys with parameters, rendered in each reader's
// language, one row per admin and event key, never twice; the tick then pushes them outside the admin's quiet hours.

export interface AdminNotice {
  /** What it is about, for deduplication: "sync:paused:<account>:<until>" */
  eventKey: string;
  severity: 'info' | 'warning' | 'critical';
  /** i18n keys (packages/i18n) */
  title: string;
  body: string;
  params?: Record<string, string | number>;
  link?: string;
}

/** How long a notice may wait for its push (quiet hours, a server that was off): older ones stay in the inbox only */
const PUSH_WITHIN_MS = 24 * 3_600_000;

export async function notifyAdmins(db: Db, familyId: string, notice: AdminNotice): Promise<number> {
  const admins = await db
    .select({ id: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.familyId, familyId), eq(memberships.role, 'admin')));
  let sent = 0;
  for (const admin of admins) {
    const [dup] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, admin.id), eq(notifications.eventKey, notice.eventKey)));
    if (dup) continue;
    await db.insert(notifications).values({
      userId: admin.id,
      familyId,
      eventKey: notice.eventKey,
      severity: notice.severity,
      title: notice.title,
      body: notice.body,
      params: notice.params ?? null,
      link: notice.link ?? '/more/sync',
    });
    sent++;
  }
  return sent;
}

/**
 * A note about the host itself (an update, a backup) goes to the admins of the instance's first family, the one that
 * set it up (docs/running.md 13): the other families on it hear nothing about the host they do not run.
 */
export async function notifyHost(db: Db, notice: AdminNotice): Promise<number> {
  const [first] = await db
    .select({ id: families.id })
    .from(families)
    .orderBy(asc(families.createdAt), asc(families.id))
    .limit(1);
  // More shows the version that runs
  return first ? notifyAdmins(db, first.id, { link: '/more', ...notice }) : 0;
}

/**
 * The notes that are pushed, by the start of their event key: the collector's (a pause or a refused login, drift,
 * another family following a child) and the host's. A row of any other kind is never pushed from here.
 */
const ADMIN_KEYS = ['sync', 'drift', 'follow', 'host'] as const;

/** The older addresses a notice may still carry, as the app has them now (web/src/lib/inbox.ts) */
const MOVED: Record<string, string> = { '/sync': '/more/sync', '/family': '/more/family' };

/**
 * Pushes the admin notices nobody has read and no push has taken yet, outside each admin's quiet hours (a backup that
 * failed at night is pushed in the morning). Several notices of one kind waiting for one person are one push, the
 * newest (a diary that changed many fields at once). The rows stay in the inbox whatever happens.
 */
export async function pushAdminNotices(db: Db, now: Date): Promise<number> {
  const rows = await db
    .select({ row: notifications, timezone: users.timezone, settings: users.settings })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.userId))
    // only to someone who is still an admin of the note's family (a demoted admin keeps the row, not the push)
    .innerJoin(
      memberships,
      and(
        eq(memberships.userId, notifications.userId),
        eq(memberships.familyId, notifications.familyId),
        eq(memberships.role, 'admin'),
      ),
    )
    .where(
      and(
        isNull(notifications.ruleId),
        isNull(notifications.studentId),
        isNull(notifications.sentAt),
        isNull(notifications.readAt),
        or(...ADMIN_KEYS.map((prefix) => like(notifications.eventKey, `${prefix}:%`))),
        gte(notifications.createdAt, new Date(now.getTime() - PUSH_WITHIN_MS)),
      ),
    )
    .orderBy(desc(notifications.createdAt));
  const zones = new Map<string, string>();
  const zoneOf = async (familyId: string | null) => {
    if (!familyId) return 'UTC';
    if (!zones.has(familyId)) {
      const [account] = await db
        .select({ providerId: diaryAccounts.providerId })
        .from(diaryAccounts)
        .where(eq(diaryAccounts.familyId, familyId))
        .orderBy(asc(diaryAccounts.createdAt), asc(diaryAccounts.id))
        .limit(1);
      zones.set(familyId, (account && getProvider(account.providerId)?.manifest.timezone) || 'UTC');
    }
    return zones.get(familyId)!;
  };
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.row.userId}|${r.row.title}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let pushed = 0;
  for (const [newest, ...older] of groups.values()) {
    if (!newest) continue;
    const zone = newest.timezone ?? (await zoneOf(newest.row.familyId));
    if (outOfQuiet(now, zone, quietHoursOf(newest.settings)) > now) continue;
    const row = { ...newest.row, link: MOVED[newest.row.link ?? ''] ?? newest.row.link };
    await pushOut(db, row, [], now, zone).catch(() => undefined);
    // taken: pushed, or nobody had a device; either way it is not tried again
    await db
      .update(notifications)
      .set({ sentAt: now })
      .where(
        and(
          inArray(
            notifications.id,
            [newest, ...older].map((r) => r.row.id),
          ),
          isNull(notifications.sentAt),
        ),
      );
    pushed++;
  }
  return pushed;
}
