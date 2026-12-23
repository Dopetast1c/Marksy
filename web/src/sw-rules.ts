// What the service worker (sw.ts, docs/design.md 14 "Offline") does with a request: pure, so it is tested without a
// worker. Only GET requests of the app's own scope are touched; everything else goes to the network untouched.
//
// - `shell`: a page load. Network first, the last good page when there is none, so the app opens offline.
// - `asset`: a hashed file under assets/. It never changes, so the cached copy answers first.
// - `api`: a read of the API. Network first; the last good answer when the server cannot be reached, stamped with the
//   time it was stored, so the app says how old the data is. The health check is never cached: its failure is how the
//   app knows it is offline. Signing in, out and the export are never cached either.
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

/** API paths never stored on the device */
const NEVER = ['/api/health', '/api/auth/login', '/api/auth/logout', '/api/family/export', '/api/docs'];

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

/** The caches to delete when a new version takes over: every `marksy-` cache that is not one of this version's */
export function staleCaches(existing: readonly string[], version: string): string[] {
  const keep = new Set(Object.values(cacheNames(version)));
  return existing.filter((name) => name.startsWith('marksy-') && !keep.has(name));
}
