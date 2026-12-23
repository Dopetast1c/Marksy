import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_CACHE } from '../sw-rules';
import { checkOfflineOwner, forgetOfflineData } from './pwa';

// The data the device keeps for offline use follows who is signed in (docs/design.md 14 "Offline"): a fake of the
// browser's CacheStorage with one cache of addresses.

function fakeCaches() {
  const stores = new Map<string, Set<string>>();
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Set());
    const urls = stores.get(name)!;
    return {
      keys: async () => [...urls].map((url) => ({ url })),
      delete: async (url: string) => urls.delete(url),
      put: (url: string) => urls.add(url),
    };
  };
  return {
    stores,
    api: {
      has: async (name: string) => stores.has(name),
      open: async (name: string) => open(name),
      delete: async (name: string) => stores.delete(name),
    },
    fill: (...urls: string[]) => urls.forEach((u) => open(API_CACHE).put(u)),
  };
}

const at = (path: string) => `https://home.example/api/${path}`;
const me = (user: string, family: string | null, kids: string[]) => ({
  user: { id: user },
  family: family ? { id: family } : null,
  students: kids.map((id) => ({ id })),
});

describe('the data stored for offline use (lib/pwa.ts)', () => {
  let fake: ReturnType<typeof fakeCaches>;
  beforeEach(() => {
    fake = fakeCaches();
    vi.stubGlobal('caches', fake.api);
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('another person or another family empties it', async () => {
    await checkOfflineOwner(me('parent-a', 'family-1', ['kid-a']));
    fake.fill(at('students/kid-a/home'), at('family'));
    await checkOfflineOwner(me('parent-a', 'family-1', ['kid-a']));
    expect(fake.stores.get(API_CACHE)?.size).toBe(2);
    // the same person moved to another family keeps the session, never the first family's data
    await checkOfflineOwner(me('parent-a', 'family-2', ['kid-a']));
    expect(fake.stores.has(API_CACHE)).toBe(false);
    fake.fill(at('family'));
    await checkOfflineOwner(me('parent-b', 'family-2', []));
    expect(fake.stores.has(API_CACHE)).toBe(false);
  });

  it('a child no longer listed loses their stored answers, the others stay', async () => {
    await checkOfflineOwner(me('parent-a', 'family-1', ['kid-a', 'kid-b']));
    fake.fill(at('students/kid-a/home'), at('students/kid-b/marks?from=2026-12-01'), at('auth/me'));
    await checkOfflineOwner(me('parent-a', 'family-1', ['kid-a']));
    expect([...fake.stores.get(API_CACHE)!]).toEqual([at('students/kid-a/home'), at('auth/me')]);
  });

  it('signing out forgets whose data it was', async () => {
    await checkOfflineOwner(me('parent-a', 'family-1', ['kid-a']));
    fake.fill(at('students/kid-a/home'));
    await forgetOfflineData();
    expect(fake.stores.has(API_CACHE)).toBe(false);
    // the next sign-in, even the same person's, starts from an empty device
    fake.fill(at('students/kid-a/home'));
    await checkOfflineOwner(me('parent-a', 'family-1', ['kid-a']));
    expect(fake.stores.has(API_CACHE)).toBe(false);
  });
});
