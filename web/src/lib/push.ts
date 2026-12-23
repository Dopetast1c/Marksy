import { api, data } from '../api/client';
import { BASE } from './base';

// Web Push on this device (notify.push.title; docs/design.md 11). The service worker of a production build receives
// the messages (sw.ts); here the person turns them on or off. A subscription belongs to whoever turned it on, in the
// session they did it in (the server sends nothing after it ends): signing out takes it off, and another person
// signing in on the device drops it (checkPushOwner from lib/pwa.ts), so a phone never shows someone else's messages.
// iPhones and iPads take push only in the app installed to the home screen.

/**
 * on, off; install: the browser takes push only from the installed app; server: no VAPID keys on this server; denied:
 * blocked in the browser's settings; unsupported: no push in this browser (or no service worker: development)
 */
export type PushState = 'on' | 'off' | 'install' | 'server' | 'denied' | 'unsupported';

function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function standalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration(`${BASE}/`).catch(() => undefined)) ?? null;
}

/** The server's key, base64url as VAPID gives it, as the bytes the browser takes */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const b64 = key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function pushState(publicKey: string | null): Promise<PushState> {
  if (typeof window === 'undefined') return 'unsupported';
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!supported) return isIos() && !standalone() ? 'install' : 'unsupported';
  if (!publicKey) return 'server';
  const reg = await registration();
  if (!reg) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
}

async function tell(sub: PushSubscription) {
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error('push subscription without keys');
  await data(
    api.POST('/api/push/subscription', {
      body: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } },
    }),
  );
}

/**
 * Who turned push on on this device (a user id). Kept apart from the offline data's owner, which every sign-in and
 * every ended session empties (lib/pwa.ts): this one survives them, so the next person signing in is told apart.
 */
const PUSH_OWNER_KEY = 'marksy.push.owner';

function pushOwner(): string | null {
  try {
    return localStorage.getItem(PUSH_OWNER_KEY);
  } catch {
    return null;
  }
}

function setPushOwner(userId: string | null) {
  try {
    if (userId) localStorage.setItem(PUSH_OWNER_KEY, userId);
    else localStorage.removeItem(PUSH_OWNER_KEY);
  } catch {
    // no storage (a private window): no owner is known, so the next sign-in drops the subscription
  }
}

/** Asks the browser, subscribes this device for this person and tells the server; returns the state after */
export async function pushOn(publicKey: string, userId: string): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  await tell(sub);
  setPushOwner(userId);
  return 'on';
}

/**
 * The device's push and the person signed in now (after a sign-in, and when the settings open): the owner's
 * subscription is told to the server again, for this session; anyone else's is dropped from the device without telling
 * the server (it is not theirs), and the server stops sending to it once its session has ended
 */
export async function checkPushOwner(userId: string): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (!sub) return;
  if (pushOwner() === userId) await tell(sub).catch(() => undefined);
  else await dropPush();
}

/** Push off on this device: the server forgets it, and so does the browser's push service */
export async function pushOff(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  setPushOwner(null);
  if (!sub) return;
  await api.POST('/api/push/subscription/remove', { body: { endpoint: sub.endpoint } }).catch(() => null);
  await sub.unsubscribe().catch(() => false);
}

/** The subscription off the device, without telling the server */
export async function dropPush(): Promise<void> {
  setPushOwner(null);
  const sub = await (await registration())?.pushManager.getSubscription();
  await sub?.unsubscribe().catch(() => false);
}
