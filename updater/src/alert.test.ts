import { describe, expect, it, vi } from 'vitest';
import { updateAlert } from './alert';
import type { Attempt } from './history';

const attempt = (outcome: Attempt['outcome']): Attempt => ({
  at: '2026-12-24T10:00:00.000Z',
  trigger: 'poll',
  channel: '1',
  from: '1.12.0',
  to: '1.13.0',
  outcome,
});

describe('the update alert (alert.ts)', () => {
  it('a failed, rolled back or refused update goes to the server; anything else stays in the log', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const calls: { url: string; init: RequestInit }[] = [];
    const post = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const send = updateAlert('http://server:3001', 'secret', post);
    for (const o of ['rolled_back', 'failed', 'refused_signature'] as const) await send(attempt(o));
    for (const o of ['updated', 'waiting_quiet_hours', 'waiting_collector', 'paused'] as const) await send(attempt(o));
    expect(calls.map((c) => JSON.parse(c.init.body as string) as unknown)).toEqual([
      { kind: 'update', from: '1.12.0', to: '1.13.0', outcome: 'rolled_back' },
      { kind: 'update', from: '1.12.0', to: '1.13.0', outcome: 'failed' },
      { kind: 'update', from: '1.12.0', to: '1.13.0', outcome: 'refused_signature' },
    ]);
    expect(calls[0]!.url).toBe('http://server:3001/internal/alert');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer secret');
    vi.restoreAllMocks();
  });

  it('a server that does not answer never stops the updater', async () => {
    const lines: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((s) => {
      lines.push(String(s));
      return true;
    });
    const down = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as unknown as typeof fetch;
    await expect(updateAlert('http://server:3001', 'secret', down)(attempt('failed'))).resolves.toBeUndefined();
    const old = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    await updateAlert('http://server:3001', 'secret', old)(attempt('failed'));
    expect(lines.join('')).toMatch(/update alert not sent/);
    expect(lines.join('')).toMatch(/update alert not taken/);
    // the token never reaches the log
    expect(lines.join('')).not.toMatch(/secret/);
    vi.restoreAllMocks();
  });
});
