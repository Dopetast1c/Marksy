// What the service worker (sw.ts, docs/design.md 14 "Offline") does with a request: pure, so it is tested without a
// worker. Only GET requests of the app's own scope are touched; everything else goes to the network untouched.
//
// - `shell`: a page load. Network first, the last good page when there is none, so the app opens offline.
// - `asset`: a hashed file under assets/. It never changes, so the cached copy answers first.
// - `api`: a read of the API. Network first; the last good answer when the server cannot be reached, stamped with the
//   time it was stored, so the app says how old the data is, and never older than a session lasts. The health check is
//   never cached: its failure is how the app knows it is offline. Signing in, out, the export, invites and push neither.
// - `static`: any other file of the app (icons, wallpapers, the manifest). Network first, the cached copy offline.

export type Route = 'shell' | 'asset' | 'api' | 'static' | 'none';

/** The stored answers of the API, the same in every version (the page empties it, lib/pwa.ts) */
export const API_CACHE = 'marksy-api';

/** The caches of the app; anything else under the `marksy-` prefix is an older version's and is deleted */
export const cacheNames = (version: string) => ({
  shell: `marksy-shell-${version}`,
  // per version, so the files of older versions go with them
  assets: `marksy-assets-${version}`,
  // the data survives an update: an update must not empty the app offline
  api: API_CACHE,
});

/** The header a stored answer of the API carries when it is served offline: when it was stored (ISO) */
export const STORED_AT = 'X-Marksy-Stored-At';

/**
 * API paths never stored on the device: how the app learns it is offline, signing in and out, the export, the docs,
 * and an invite's preview (a family's and its children's names, seen before anyone signs in)
 */
const NEVER = [
  '/api/health',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/family/export',
  '/api/docs',
  '/api/openapi.json',
  '/api/invites',
  '/api/push',
];

/**
 * How long a stored answer may be shown offline: a session's own life (server/src/http/session.ts), so the device never
 * shows a child's data longer than the session that read it could have
 */
export const OFFLINE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Whether a stored answer, stamped at `storedAt`, is too old to show (or carries no stamp at all) */
export function tooOld(storedAt: string | null, now: number): boolean {
  const at = storedAt ? Date.parse(storedAt) : NaN;
  return Number.isNaN(at) || now - at > OFFLINE_MAX_AGE_MS;
}

/**
 * The stored answers about a child the person no longer sees (a link stopped, a child's data deleted, a member moved
 * to another family): the addresses under /api/students/<id>/ whose id is not among `seen`
 */
export function strangers(urls: readonly string[], seen: ReadonlySet<string>): string[] {
  return urls.filter((url) => {
    const id = /\/api\/students\/([^/?#]+)/.exec(new URL(url).pathname)?.[1];
    return id !== undefined && !seen.has(decodeURIComponent(id));
  });
}

export function routeOf(req: { url: string; method: string; mode?: string }, scope: string): Route {
  if (req.method !== 'GET') return 'none';
  const url = new URL(req.url);
  const base = new URL(scope);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return 'none';
  // the path inside the app's scope, with its leading slash
  const path = `/${url.pathname.slice(base.pathname.length)}`;
  if (path.startsWith('/api/')) return NEVER.some((p) => path === p || path.startsWith(`${p}/`)) ? 'none' : 'api';
  if (req.mode === 'navigate') return 'shell';
  if (path.startsWith('/assets/')) return 'asset';
  if (path === '/sw.js') return 'none';
  return 'static';
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** A push's message as the server sends it (server/src/notify/push.ts), or null for anything else */
export function pushMessage(data: unknown): PushMessage | null {
  if (!data || typeof data !== 'object') return null;
  const m = data as Record<string, unknown>;
  if (typeof m.title !== 'string' || !m.title) return null;
  return {
    title: m.title,
    body: typeof m.body === 'string' ? m.body : '',
    url: typeof m.url === 'string' ? m.url : '/inbox',
    tag: typeof m.tag === 'string' ? m.tag : '',
  };
}

/**
 * The address a tapped push opens: the app's own path under its scope; anything else (another site, a protocol, "//")
 * opens the inbox
 */
export function pushTarget(url: unknown, scope: string): string {
  const path = typeof url === 'string' && /^\/(?!\/)[\w\-./?=&%]*$/.test(url) && !url.includes('..') ? url : '/inbox';
  const href = new URL(path.slice(1), scope).href;
  // an encoded "..", or anything else the parser turns into a way out of the app, opens the inbox
  return href.startsWith(scope) ? href : new URL('inbox', scope).href;
}

/** The caches to delete when a new version takes over: every `marksy-` cache that is not one of this version's */
export function staleCaches(existing: readonly string[], version: string): string[] {
  const keep = new Set(Object.values(cacheNames(version)));
  return existing.filter((name) => name.startsWith('marksy-') && !keep.has(name));
}
