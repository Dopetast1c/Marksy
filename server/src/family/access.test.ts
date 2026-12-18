import { describe, expect, it } from 'vitest';
import { keptLogin } from './access';

// A diary login is kept from a parent when every child of the family it shows is kept from them (design.md 7.6)

describe('keptLogin', () => {
  const sources = [
    { accountId: 'both', studentId: 'a' },
    { accountId: 'both', studentId: 'b' },
    { accountId: 'own-b', studentId: 'b' },
    { accountId: 'match', studentId: 'not-yet-followed' },
  ];
  const linked = new Set(['a', 'b']);

  it('a parent who sees only a: the login of b alone is kept, the shared one and a choice-only one are not', () => {
    const seen = new Set(['a']);
    expect(keptLogin(seen, sources, linked, 'both')).toBe(false);
    expect(keptLogin(seen, sources, linked, 'own-b')).toBe(true);
    expect(keptLogin(seen, sources, linked, 'match')).toBe(false);
    expect(keptLogin(seen, sources, linked, 'no-children-yet')).toBe(false);
  });

  it('the admin keeps nothing', () => {
    expect(keptLogin(null, sources, linked, 'own-b')).toBe(false);
  });
});
