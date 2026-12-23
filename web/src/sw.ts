import { cacheNames, pushMessage, pushTarget, routeOf, staleCaches, STORED_AT, tooOld } from './sw-rules';
import type { Route } from './sw-rules';

// The service worker (docs/design.md 13, 14 "Offline"; build-plan M8): the app opens without a network, with the last
// data it showed, and says how old that data is. Built as its own file, sw.js at the root of the app's scope
// (vite.config.ts), and registered by lib/pwa.ts in a production build only. What it does with a request is
// sw-rules.ts. A new version takes over at once: page loads go to the network first, so an old page is never kept
// alive by the worker, and the update prompt (UpdatePrompt) still names the version and reloads.
//
// Stored answers of the API belong to whoever was signed in: the page empties them when anyone signs in or out and
// when the session ends, and drops a child's when the person no longer sees the child (api/client.ts, lib/pwa.ts);
// none is shown offline once older than a session lasts.

// the worker's own types, kept here: the DOM types of the app and the worker's own do not mix in one program
interface SwEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface SwFetchEvent extends SwEvent {
  readonly request: Request;
  respondWith(answer: Promise<Response>): void;
}
interface SwPushEvent extends SwEvent {
  readonly data: { json(): unknown } | null;
}
interface SwNotificationEvent extends SwEvent {
  readonly notification: { readonly data: unknown; close(): void };
}
interface SwWindow {
  readonly url: string;
  focus(): Promise<unknown>;
  navigate(url: string): Promise<unknown>;
}
interface SwScope {
  readonly registration: {
    readonly scope: string;
    showNotification(title: string, options: Record<string, unknown>): Promise<void>;
  };
  readonly clients: {
    claim(): Promise<void>;
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<readonly SwWindow[]>;
    openWindow(url: string): Promise<unknown>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: SwEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: SwFetchEvent) => void): void;
  addEventListener(type: 'push', listener: (event: SwPushEvent) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: SwNotificationEvent) => void): void;
}

const sw = self as unknown as SwScope;
const names = cacheNames(__MARKSY_VERSION__);

sw.addEventListener('install', (event) => {
  event.waitUntil(sw.skipWaiting());
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of staleCaches(await caches.keys(), __MARKSY_VERSION__)) await caches.delete(name);
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener('fetch', (event) => {
  const route = routeOf(event.request, sw.registration.scope);
  if (route !== 'none') event.respondWith(answer(event.request, route));
});

// Web Push (design.md 11): the server sends the text in the reader's language and the app's own path; a tap opens it
// in a window of the app that is already open, or a new one
sw.addEventListener('push', (event) => {
  const message = pushMessage(event.data?.json());
  if (!message) return;
  event.waitUntil(
    sw.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      icon: new URL('icons/icon-192.png', sw.registration.scope).href,
      badge: new URL('icons/icon-192.png', sw.registration.scope).href,
      data: { url: message.url },
    }),
  );
});

sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = pushTarget((event.notification.data as { url?: unknown } | null)?.url, sw.registration.scope);
  event.waitUntil(
    (async () => {
      const open = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = open.find((c) => c.url.startsWith(sw.registration.scope));
      if (mine) {
        await mine.navigate(target);
        await mine.focus();
      } else await sw.clients.openWindow(target);
    })(),
  );
});

async function answer(req: Request, route: Exclude<Route, 'none'>): Promise<Response> {
  if (route === 'asset') {
    const hit = await caches.match(req, { cacheName: names.assets });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok) await (await caches.open(names.assets)).put(req, res.clone());
    return res;
  }
  const cacheName = route === 'api' ? names.api : names.shell;
  // every address of the app is the same page: it is kept once, under the scope's own address
  const key = route === 'shell' ? sw.registration.scope : req;
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const copy = route === 'api' ? await stamped(res.clone()) : res.clone();
      await (await caches.open(cacheName)).put(key, copy);
    }
    return res;
  } catch (err) {
    const hit = await caches.match(key, { cacheName });
    // a child's data is never shown from the device longer than the session that read it could have lasted
    if (hit && route === 'api' && tooOld(hit.headers.get(STORED_AT), Date.now())) {
      await (await caches.open(cacheName)).delete(key);
      throw err;
    }
    if (hit) return hit;
    throw err;
  }
}

/** A copy of an answer of the API with the time it was stored, which the app shows when it is served offline */
async function stamped(res: Response): Promise<Response> {
  const headers = new Headers(res.headers);
  headers.set(STORED_AT, new Date().toISOString());
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers });
}
