import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { notificationChannels } from '../db/schema';
import type { AppDeps } from '../http/context';
import { memberOf } from '../http/context';
import { HttpError } from '../http/errors';
import { route } from '../http/route';
import { pushEndpointAllowed, pushSender } from '../notify/push';

// Web Push on this device (notify.push.title; docs/design.md 11): the server's public key, and a device's subscription
// put on or taken off. A subscription belongs to the one person signed in on the device, and to the session it was
// turned on in: subscribing takes it from anyone it belonged to before (a shared tablet, someone else signed in
// earlier), and nothing is sent once that session has ended (signed out, expired, a restore), so a phone never shows
// another person's messages. Only the same device can be taken over: its keys must match.

/** Devices one person may have; the oldest goes past it */
const MAX_DEVICES = 10;

const endpoint = z.string().max(1000).refine(pushEndpointAllowed, 'not a browser push service');

const subscription = z.object({
  endpoint,
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

const sameEndpoint = (value: string) => sql`${notificationChannels.config}->>'endpoint' = ${value}`;

export function pushRoutes(deps: AppDeps): Router {
  const r = Router();

  route(
    r,
    {
      method: 'get',
      path: '/api/push/config',
      summary: 'The server’s public VAPID key, or null when push is not set up here',
      tags: ['notifications'],
      access: 'member',
      response: z.object({ publicKey: z.string().nullable() }),
    },
    async () => ({ publicKey: pushSender()?.publicKey ?? null }),
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/push/subscription',
      summary: 'Push on this device for the person signed in (taken from anyone else it belonged to)',
      tags: ['notifications'],
      access: 'member',
      body: subscription,
      status: 204,
      response: null,
    },
    async (req, { body }) => {
      const me = memberOf(req);
      await deps.db.transaction(async (tx) => {
        const held = await tx
          .select({ id: notificationChannels.id, config: notificationChannels.config })
          .from(notificationChannels)
          .where(and(eq(notificationChannels.type, 'webpush'), sameEndpoint(body.endpoint)));
        // the same device and browser subscription give the same keys; another device's endpoint is not taken
        const sameDevice = (config: unknown) => {
          const keys = (config as { keys?: { p256dh?: string; auth?: string } } | null)?.keys;
          return keys?.p256dh === body.keys.p256dh && keys?.auth === body.keys.auth;
        };
        if (held.some((h) => !sameDevice(h.config)))
          throw new HttpError(409, 'push_device_taken', 'This push address belongs to another device');
        if (held.length)
          await tx.delete(notificationChannels).where(
            inArray(
              notificationChannels.id,
              held.map((h) => h.id),
            ),
          );
        await tx.insert(notificationChannels).values({
          userId: me.userId,
          type: 'webpush',
          config: { endpoint: body.endpoint, keys: body.keys, session: me.sessionId },
        });
        const mine = await tx
          .select({ id: notificationChannels.id })
          .from(notificationChannels)
          .where(and(eq(notificationChannels.userId, me.userId), eq(notificationChannels.type, 'webpush')))
          .orderBy(asc(notificationChannels.createdAt), asc(notificationChannels.id));
        const extra = mine.slice(0, Math.max(0, mine.length - MAX_DEVICES)).map((c) => c.id);
        if (extra.length) await tx.delete(notificationChannels).where(inArray(notificationChannels.id, extra));
      });
    },
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/push/subscription/remove',
      summary: 'Push off on this device (the person’s own subscription only)',
      tags: ['notifications'],
      access: 'member',
      body: z.object({ endpoint }),
      status: 204,
      response: null,
    },
    async (req, { body }) => {
      const me = memberOf(req);
      await deps.db
        .delete(notificationChannels)
        .where(
          and(
            eq(notificationChannels.userId, me.userId),
            eq(notificationChannels.type, 'webpush'),
            sameEndpoint(body.endpoint),
          ),
        );
    },
  );

  return r;
}
