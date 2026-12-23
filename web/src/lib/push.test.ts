import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPushOwner, keyBytes, pushOff, pushOn, pushState } from './push';
import { forgetOfflineData } from './pwa';

// Web Push on this device (lib/push.ts): what the settings row says, and turning it on and off

function device({ permission = 'default', sub = null as null | { endpoint: string } } = {}) {
  const posted: { url: string; body: unknown }[] = [];
  let current = sub
    ? {
        ...sub,
        toJSON: () => ({ endpoint: sub.endpoint, keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: vi.fn(async () => true),
      }
    : null;
  const pushManager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async () => {
      current = {
        endpoint: 'https://push.example/new',
        toJSON: () => ({ endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: vi.fn(async () => true),
      };
      return current;
    }),
  };
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal(
    'Notification',
    Object.assign(function Notification() {}, {
      permission,
      requestPermission: vi.fn(async () => 'granted'),
    }),
  );
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: vi.fn(async () => ({ pushManager })) },
  });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const req = input as Request;
    posted.push({ url: req.url, body: await req.clone().json() });
    return new Response(null, { status: 204 });
  });
  return { posted, pushManager, current: () => current };
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

describe('push on this device (lib/push.ts)', () => {
  it('turns the server’s base64url key into bytes', () => {
    expect([...keyBytes('AQID_-8')]).toEqual([1, 2, 3, 255, 239]);
  });

  it('says why there is no switch: no push in the browser, none on the server, blocked', async () => {
    expect(await pushState('key')).toBe('unsupported');
    device();
    expect(await pushState(null)).toBe('server');
    expect(await pushState('AQID')).toBe('off');
    vi.unstubAllGlobals();
    device({ permission: 'denied' });
    expect(await pushState('AQID')).toBe('denied');
  });

  it('on: asks, subscribes and tells the server; off: tells the server and unsubscribes', async () => {
    const d = device();
    expect(await pushOn('AQID', 'user-a')).toBe('on');
    expect(d.pushManager.subscribe).toHaveBeenCalledOnce();
    expect(d.posted.at(-1)).toMatchObject({
      url: expect.stringMatching(/\/api\/push\/subscription$/),
      body: { endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } },
    });
    expect(await pushState('AQID')).toBe('on');
    const sub = d.current()!;
    await pushOff();
    expect(d.posted.at(-1)).toMatchObject({
      url: expect.stringMatching(/\/api\/push\/subscription\/remove$/),
      body: { endpoint: 'https://push.example/new' },
    });
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });

  it('another person signing in on the device drops its push; its owner’s is told to the server again', async () => {
    const d = device();
    await pushOn('AQID', 'user-a');
    // the offline data is emptied at every sign-in; the push owner is not
    await forgetOfflineData();
    const before = d.posted.length;
    await checkPushOwner('user-a');
    expect(d.posted.length).toBe(before + 1);
    expect(d.posted.at(-1)!.url).toMatch(/\/api\/push\/subscription$/);
    const sub = d.current()!;
    await checkPushOwner('user-b');
    // dropped on the device, nothing said to the server for someone else
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
    expect(d.posted.length).toBe(before + 1);
  });
});
