import { beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n } from '../i18n';
import { termTitle } from './period';

beforeAll(() => {
  initI18n('en');
});

describe('termTitle', () => {
  it('names a term by its kind and number, never by the diary’s label', () => {
    const t = i18n.t.bind(i18n);
    // a machine key a diary may send, and the digit of the demo diaries: neither is a name to show
    expect(termTitle(t, { termLabel: 'TERM_KEY_2', termKind: 'quarter', termIndex: 2, offset: 0 })).toBe('Quarter II');
    expect(termTitle(t, { termLabel: '2', termKind: 'trimester', termIndex: 2, offset: 0 })).toBe('Trimester II');
    expect(termTitle(t, { termLabel: null, termKind: null, termIndex: null, offset: 2 })).toBe('Term III');
  });
});
