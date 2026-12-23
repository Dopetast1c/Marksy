import { describe, expect, it } from 'vitest';
import { cacheNames, routeOf, staleCaches } from './sw-rules';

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
      // never stored: how the app learns it is offline, signing in and out, the export
      for (const path of ['api/health', 'api/auth/login', 'api/auth/logout', 'api/family/export', 'api/docs/x'])
        expect(routeOf(get(at(path)), scope)).toBe('none');
      expect(routeOf(get(at('sw.js')), scope)).toBe('none');
      // writes, other origins and addresses outside the scope go to the network untouched
      expect(routeOf({ url: at('api/students/kid/study/start'), method: 'POST' }, scope)).toBe('none');
      expect(routeOf(get('https://elsewhere.example/api/x'), scope)).toBe('none');
    });
  }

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
});
