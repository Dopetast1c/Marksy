import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import type { Db } from '../db/client';
import { notifyHost } from '../notify/admin';
import { holdSync } from './instance';
import { instanceStatus } from './status';

// The internal port (INTERNAL_PORT, docs/running.md): the status the command and the updater read, the hold the
// updater takes so that no collector run starts while it replaces the server, and the updater's word that an update
// failed. It is never routed by the proxy, and
// every request carries MARKSY_INTERNAL_TOKEN, so another container on the network cannot use it either.

/** The longest hold one call may take: an update that takes longer has failed anyway */
const MAX_HOLD_MINUTES = 30;

const digest = (s: string) => createHash('sha256').update(s).digest();

/** A version as the updater names it: "1.13.0", "dev", a pre-release, a digest channel's "edge@1a2b3c4d5e6f" */
const VERSION = /^[\w.+@-]{1,60}$/;

/** What the updater reports (updater/src/history.ts, Outcome), and how it reads in the admin's inbox */
const UPDATE_OUTCOMES: Record<string, { severity: 'warning' | 'critical'; body: string }> = {
  rolled_back: { severity: 'warning', body: 'notification.updateFailed.rolledBack' },
  failed: { severity: 'warning', body: 'notification.updateFailed.failed' },
  refused_signature: { severity: 'critical', body: 'notification.updateFailed.signature' },
};

export function createInternalApp(deps: { db: Db; token: string; syncEnv: boolean; now?: () => Date }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1kb' }));
  const expected = digest(`Bearer ${deps.token}`);
  app.use((req, res, next) => {
    if (timingSafeEqual(digest(req.get('authorization') ?? ''), expected)) return next();
    res.status(401).json({ error: { code: 'unauthorized', message: 'Token required' } });
  });
  const now = () => deps.now?.() ?? new Date();

  app.get('/internal/status', async (_req, res, next) => {
    try {
      res.json(await instanceStatus(deps.db, { syncEnv: deps.syncEnv, now: now() }));
    } catch (err) {
      next(err);
    }
  });
  // { minutes }: no run starts until then; 0 ends the hold
  app.post('/internal/hold', (req, res) => {
    const minutes = Math.min(
      MAX_HOLD_MINUTES,
      Math.max(0, Number((req.body as { minutes?: unknown })?.minutes ?? 0) || 0),
    );
    holdSync(minutes ? now().getTime() + minutes * 60_000 : 0);
    res.json({ heldUntil: minutes ? new Date(now().getTime() + minutes * 60_000).toISOString() : null });
  });
  // { kind: "update", from, to, outcome }: the updater says an update failed or was refused; the instance's admins are
  // told once per version and outcome (design.md 11)
  app.post('/internal/alert', async (req, res, next) => {
    const body = (req.body ?? {}) as { kind?: unknown; from?: unknown; to?: unknown; outcome?: unknown };
    const version = (v: unknown) => (typeof v === 'string' && VERSION.test(v) ? v : null);
    const from = version(body.from);
    const to = version(body.to);
    const outcome =
      typeof body.outcome === 'string' && Object.hasOwn(UPDATE_OUTCOMES, body.outcome)
        ? UPDATE_OUTCOMES[body.outcome]
        : undefined;
    if (body.kind !== 'update' || !from || !to || !outcome)
      return res.status(400).json({ error: { code: 'invalid', message: 'kind, from, to and outcome required' } });
    try {
      const sent = await notifyHost(deps.db, {
        eventKey: `host:update:${to}:${body.outcome as string}`,
        severity: outcome.severity,
        title: 'notification.updateFailed.title',
        body: outcome.body,
        params: { from, to },
      });
      res.json({ sent });
    } catch (err) {
      next(err);
    }
  });
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'No such route' } });
  });
  return app;
}
