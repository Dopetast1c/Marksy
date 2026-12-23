import { describe, expect, it } from 'vitest';
import { byDay, inboxPath, readableParams } from './inbox';

describe('the inbox (lib/inbox.ts)', () => {
  it('leads a row to its screen, the older addresses of More included', () => {
    expect(inboxPath('/s/kid/subjects/sub')).toBe('/s/kid/subjects/sub');
    expect(inboxPath('/sync')).toBe('/more/sync');
    expect(inboxPath('/family')).toBe('/more/family');
    expect(inboxPath('/more/tags')).toBe('/more/tags');
    expect(inboxPath('/sync?x=1')).toBe('/more/sync?x=1');
    // nothing outside the app, nothing unknown
    expect(inboxPath('https://elsewhere.example/')).toBe('/');
    expect(inboxPath('/admin')).toBe('/');
    expect(inboxPath(null)).toBe('/');
  });

  it('groups rows by the reader’s day, newest first as they come', () => {
    const rows = [
      { id: 'a', at: '2026-12-23T20:30:00Z' },
      { id: 'b', at: '2026-12-23T08:00:00Z' },
      { id: 'c', at: '2026-12-22T22:30:00Z' },
    ];
    // at UTC+3 all three came on the 23rd; in UTC the last one came the day before
    expect(byDay(rows, 'Europe/Minsk').map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ['2026-12-23', ['a', 'b', 'c']],
    ]);
    expect(byDay(rows, 'UTC').map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ['2026-12-23', ['a', 'b']],
      ['2026-12-22', ['c']],
    ]);
  });

  it('a moment in a message reads in the reader’s language and zone; other values stay', () => {
    const out = readableParams({ until: '2026-12-23T10:00:00.000Z', child: 'Ann', n: 3 }, 'UTC', 'en');
    expect(out).toEqual({ until: 'December 23 at 10:00', child: 'Ann', n: 3 });
    expect(readableParams(null, 'UTC', 'en')).toEqual({});
  });
});
