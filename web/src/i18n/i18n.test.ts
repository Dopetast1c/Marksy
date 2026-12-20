import { afterEach, describe, expect, it } from 'vitest';
import {
  connectLanguage,
  i18n,
  initialLanguage,
  initI18n,
  languageOverride,
  setLanguage,
  setLanguageOverride,
} from './index';

// The development override (docs/i18n.md 5): smoke:ui --lang and the pseudo-locale show a language on this device
// without touching the user's saved one; picking a language ends it.

describe('language override in development', () => {
  afterEach(async () => {
    await setLanguage('en');
  });

  it('wins over the device language and shows the pseudo-locale', async () => {
    initI18n('en');
    localStorage.setItem('marksy.lang', 'de');
    await setLanguageOverride('qps');
    expect(languageOverride()).toBe('qps');
    expect(initialLanguage()).toBe('qps');
    expect(i18n.t('tabs.home')).toBe('[Ĥóɱéeeeee]');
  });

  it('ignores an unknown code, and picking a language clears it', async () => {
    initI18n('en');
    localStorage.setItem('marksy.lang.override', 'xx');
    expect(languageOverride()).toBeNull();
    await setLanguageOverride('de');
    await setLanguage('fr');
    expect(languageOverride()).toBeNull();
    expect(i18n.language).toBe('fr');
  });
});

describe('the language a family connects in', () => {
  afterEach(async () => {
    await setLanguage('en');
  });

  it('is the interface language in use; else the browser’s; else English, never Russian', async () => {
    initI18n('en');
    await setLanguage('de');
    expect(connectLanguage()).toBe('de');
    const browser = Object.getOwnPropertyDescriptor(Navigator.prototype, 'languages')!;
    try {
      await setLanguageOverride('qps');
      Object.defineProperty(navigator, 'languages', { value: ['pl-PL', 'en'], configurable: true });
      expect(connectLanguage()).toBe('pl');
      Object.defineProperty(navigator, 'languages', { value: ['ja-JP'], configurable: true });
      expect(connectLanguage()).toBe('en');
    } finally {
      delete (navigator as { languages?: unknown }).languages;
      Object.defineProperty(Navigator.prototype, 'languages', browser);
    }
  });
});
