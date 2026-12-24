import type { Attempt } from './history';
import { errorText, log } from './log';

// A failed or refused update is told to the instance's admins (docs/design.md 11): the updater hands it to the server's
// internal port, which writes the inbox note and pushes it. The server that answers is the one running after the
// attempt, the previous version put back; a server too old to know the route, or not answering at all, leaves the log
// line only (`marksy.sh status` shows the history either way).

const TOLD: ReadonlySet<Attempt['outcome']> = new Set(['rolled_back', 'failed', 'refused_signature']);

export function updateAlert(
  serverInternalUrl: string,
  token: string,
  post: typeof fetch = fetch,
): (a: Attempt) => Promise<void> {
  return async (a) => {
    log.error('update needs attention', { from: a.from, to: a.to, outcome: a.outcome });
    if (!TOLD.has(a.outcome) || !a.to) return;
    try {
      const res = await post(`${serverInternalUrl}/internal/alert`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'update', from: a.from, to: a.to, outcome: a.outcome }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) log.warn('update alert not taken', { status: res.status });
    } catch (err) {
      log.warn('update alert not sent', { reason: errorText(err) });
    }
  };
}
