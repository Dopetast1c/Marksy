import { describe, expect, it } from 'vitest';
import { keptLogin } from './access';

// A diary login is kept from a parent when every child of the family it shows is kept from them (design.md 7.6); a
// login that shows none of them yet is kept only from a parent who does not see every child

describe('keptLogin', () => {
  const sources = [
    { accountId: 'both', studentId: 'a' },
    { accountId: 'both', studentId: 'b' },
    { accountId: 'own-b', studentId: 'b' },
    { accountId: 'match', studentId: 'not-yet-followed' },
  ];
  const linked = new Set(['a', 'b']);

  it('a parent who sees only a: the login of b alone is kept, so is a choice-only one; the shared one is not', () => {
    const seen = new Set(['a']);
    expect(keptLogin(seen, sources, linked, 'both', false)).toBe(false);
    expect(keptLogin(seen, sources, linked, 'own-b', false)).toBe(true);
    expect(keptLogin(seen, sources, linked, 'match', false)).toBe(true);
    expect(keptLogin(seen, sources, linked, 'no-children-yet', false)).toBe(true);
  });

  it('a parent who sees every child: a choice-only login and one with no children yet are not kept', () => {
    const seen = new Set(['a', 'b']);
    expect(keptLogin(seen, sources, linked, 'match', true)).toBe(false);
    expect(keptLogin(seen, sources, linked, 'no-children-yet', true)).toBe(false);
    expect(keptLogin(seen, sources, linked, 'own-b', true)).toBe(false);
  });

  it('the admin keeps nothing', () => {
    expect(keptLogin(null, sources, linked, 'own-b', true)).toBe(false);
  });
});
