import { describe, expect, it } from 'vitest';
import {
  cacheNames,
  OFFLINE_MAX_AGE_MS,
  pushMessage,
  pushTarget,
  routeOf,
  staleCaches,
  strangers,
  tooOld,
} from './sw-rules';

const get = (url: string, mode?: string) => ({ url, method: 'GET', mode });

describe('the service worker’s rules (sw-rules.ts)', () => {
  for (const scope of ['https://home.example/', 'https://home.example/marksy/']) {
    const at = (path: string) => `${scope}${path}`;
    it(`sorts the requests of the app at ${new URL(scope).pathname}`, () => {
      expect(routeOf(get(at('s/kid/marks'), 'navigate'), scope)).toBe('shell');
      expect(routeOf(get(at(''), 'navigate'), scope)).toBe('shell');
      expect(routeOf(get(at('assets/index-1a2b.js')), scope)).toBe('asset');
      expect(routeOf(get(at('icons/icon-192.png')), scope)).toBe('static');
      expect(routeOf(get(at('api/students/kid/home')), scope)).toBe('api');
      expect(routeOf(get(at('api/auth/me')), scope)).toBe('api');
      // never stored: how the app learns it is offline, signing in and out, the export, the docs, an invite's preview
      for (const path of [
        'api/health',
        'api/auth/login',
        'api/auth/logout',
        'api/family/export',
        'api/docs/x',
        'api/openapi.json',
        'api/invites/CODE1234',
      ])
        expect(routeOf(get(at(path)), scope)).toBe('none');
      expect(routeOf(get(at('sw.js')), scope)).toBe('none');
      // writes, other origins and addresses outside the scope go to the network untouched
      expect(routeOf({ url: at('api/students/kid/study/start'), method: 'POST' }, scope)).toBe('none');
      expect(routeOf(get('https://elsewhere.example/api/x'), scope)).toBe('none');
    });
  }

  it('a push: only a message of the server is shown, and a tap opens only the app’s own path', () => {
    expect(pushMessage({ title: 'Mark · 1 new mark', body: 'Maths 2', url: '/s/kid/marks', tag: 'n1' })).toEqual({
      title: 'Mark · 1 new mark',
      body: 'Maths 2',
      url: '/s/kid/marks',
      tag: 'n1',
    });
    expect(pushMessage({ body: 'no title' })).toBeNull();
    expect(pushMessage(null)).toBeNull();
    const scope = 'https://home.example/marksy/';
    expect(pushTarget('/s/kid/marks', scope)).toBe('https://home.example/marksy/s/kid/marks');
    expect(pushTarget('//evil.example/x', scope)).toBe('https://home.example/marksy/inbox');
    expect(pushTarget('https://evil.example/', scope)).toBe('https://home.example/marksy/inbox');
    expect(pushTarget('/../../x', scope)).toBe('https://home.example/marksy/inbox');
    expect(pushTarget('/%2e%2e/%2e%2e/x', scope)).toBe('https://home.example/marksy/inbox');
    expect(pushTarget(undefined, scope)).toBe('https://home.example/marksy/inbox');
  });

  it('outside a path scope nothing is touched', () => {
    expect(routeOf(get('https://home.example/other/api/x'), 'https://home.example/marksy/')).toBe('none');
  });

  it('a new version deletes the older caches and keeps the data', () => {
    const now = cacheNames('1.8.0');
    const old = cacheNames('1.7.0');
    expect(staleCaches([old.shell, old.assets, now.shell, now.assets, now.api, 'someone-else'], '1.8.0')).toEqual([
      old.shell,
      old.assets,
    ]);
    expect(old.api).toBe(now.api);
  });

  it('a stored answer is shown offline no longer than a session lasts', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    expect(tooOld('2026-12-22T12:00:00.000Z', now)).toBe(false);
    expect(tooOld(new Date(now - OFFLINE_MAX_AGE_MS + 1000).toISOString(), now)).toBe(false);
    expect(tooOld(new Date(now - OFFLINE_MAX_AGE_MS - 1000).toISOString(), now)).toBe(true);
    // without a stamp it cannot be dated, so it is not shown
    expect(tooOld(null, now)).toBe(true);
    expect(tooOld('yesterday', now)).toBe(true);
  });

  it('finds the stored answers about children the person no longer sees', () => {
    const base = 'https://home.example/marksy/api';
    const urls = [
      `${base}/students/kid-a/home`,
      `${base}/students/kid-b/marks?from=2026-12-01`,
      `${base}/students/kid-b`,
      `${base}/auth/me`,
      `${base}/family`,
    ];
    expect(strangers(urls, new Set(['kid-a']))).toEqual([urls[1], urls[2]]);
    expect(strangers(urls, new Set(['kid-a', 'kid-b']))).toEqual([]);
  });
});
