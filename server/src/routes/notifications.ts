import { and, count, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { notifications } from '../db/schema';
import type { AppDeps } from '../http/context';
import { memberOf } from '../http/context';
import { HttpError } from '../http/errors';
import { route } from '../http/route';
import { registry } from '../openapi';
import { visibleStudents } from './me';

// The inbox (docs/design.md 5.2b, 11): what the app sent to this person, as it was sent, for 180 days
// (server/src/retention.ts). It is the person's own, in their current family: rows of another family they belong to
// stay there, and a row about a child they no longer see is not shown (a link stopped, their access taken away). The
// text is i18n keys with parameters, rendered in the reader's language by the app.

const notificationOut = registry.register(
  'Notification',
  z.object({
    id: z.string(),
    /** The child it is about; null for a family-wide message (a digest, a diary that needs a new password) */
    studentId: z.string().nullable(),
    severity: z.string(),
    /** i18n keys (packages/i18n) and their parameters */
    title: z.string(),
    body: z.string().nullable(),
    params: z.record(z.string(), z.union([z.string(), z.number()])).nullable(),
    /** Where a tap goes, inside the app ("/s/<id>/subjects/<subject>", "/sync") */
    link: z.string().nullable(),
    /** How it was delivered besides the inbox: push, telegram; empty when only here */
    channels: z.array(z.string()),
    at: z.date(),
    readAt: z.date().nullable(),
  }),
);

/** Rows of this person in their current family, about a child they still see or about none */
async function mine(deps: AppDeps, userId: string, familyId: string): Promise<SQL> {
  const seen = (await visibleStudents(deps.db, userId, familyId)).map((s) => s.student.id);
  const about = seen.length
    ? or(isNull(notifications.studentId), inArray(notifications.studentId, seen))
    : isNull(notifications.studentId);
  return and(eq(notifications.userId, userId), eq(notifications.familyId, familyId), about)!;
}

export function notificationRoutes(deps: AppDeps): Router {
  const r = Router();
  const now = () => deps.now?.() ?? new Date();

  route(
    r,
    {
      method: 'get',
      path: '/api/notifications',
      summary: 'The inbox (notify.inbox.title), newest first, with the unread count; `before` pages back',
      tags: ['notifications'],
      access: 'member',
      query: z.object({
        before: z.coerce.date().optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      }),
      response: z.object({ items: z.array(notificationOut), unread: z.number(), more: z.boolean() }),
    },
    async (req, { query }) => {
      const me = memberOf(req);
      const where = await mine(deps, me.userId, me.familyId);
      const limit = query.limit ?? 100;
      const rows = await deps.db
        .select()
        .from(notifications)
        .where(query.before ? and(where, lt(notifications.createdAt, query.before)) : where)
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(limit + 1);
      const [unread] = await deps.db
        .select({ n: count() })
        .from(notifications)
        .where(and(where, isNull(notifications.readAt)));
      return {
        items: rows.slice(0, limit).map((n) => ({
          id: n.id,
          studentId: n.studentId,
          severity: n.severity,
          title: n.title,
          body: n.body,
          params: n.params,
          link: n.link,
          channels: n.channels,
          at: n.createdAt,
          readAt: n.readAt,
        })),
        unread: unread?.n ?? 0,
        more: rows.length > limit,
      };
    },
  );

  route(
    r,
    {
      method: 'get',
      path: '/api/notifications/unread',
      summary: 'How many inbox rows are unread: the number on the bell',
      tags: ['notifications'],
      access: 'member',
      response: z.object({ unread: z.number() }),
    },
    async (req) => {
      const me = memberOf(req);
      const [row] = await deps.db
        .select({ n: count() })
        .from(notifications)
        .where(and(await mine(deps, me.userId, me.familyId), isNull(notifications.readAt)));
      return { unread: row?.n ?? 0 };
    },
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/notifications/:nid/read',
      summary: 'Marks one inbox row read (opening it)',
      tags: ['notifications'],
      access: 'member',
      params: z.object({ nid: z.string().uuid() }),
      status: 204,
      response: null,
      errors: { 404: 'No such notification' },
    },
    async (req, { params }) => {
      const me = memberOf(req);
      const done = await deps.db
        .update(notifications)
        .set({ readAt: now() })
        .where(
          and(await mine(deps, me.userId, me.familyId), eq(notifications.id, params.nid), isNull(notifications.readAt)),
        )
        .returning({ id: notifications.id });
      if (done.length) return;
      // already read is fine; someone else's or unknown is not found
      const [row] = await deps.db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(await mine(deps, me.userId, me.familyId), eq(notifications.id, params.nid)));
      if (!row) throw new HttpError(404, 'not_found', 'No such notification');
    },
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/notifications/read-all',
      summary: '"Mark all read" (notify.inbox.readAll)',
      tags: ['notifications'],
      access: 'member',
      status: 204,
      response: null,
    },
    async (req) => {
      const me = memberOf(req);
      await deps.db
        .update(notifications)
        .set({ readAt: now() })
        .where(and(await mine(deps, me.userId, me.familyId), isNull(notifications.readAt)));
    },
  );

  return r;
}
