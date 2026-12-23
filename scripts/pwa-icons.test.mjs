import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { iconSvg, manifestOf, PNGS } from './pwa-icons.mjs';

const tokens = JSON.parse(readFileSync(new URL('../docs/tokens.json', import.meta.url), 'utf8'));
const file = (path) => new URL(`../web/public/${path}`, import.meta.url);

describe('the manifest and icons (pnpm pwa:icons)', () => {
  it('follow the tokens: run pnpm pwa:icons when this fails', () => {
    expect(readFileSync(file('manifest.webmanifest'), 'utf8')).toBe(manifestOf(tokens));
    expect(readFileSync(file('icons/icon.svg'), 'utf8')).toBe(iconSvg(tokens));
    for (const [name] of PNGS) expect(existsSync(file(`icons/${name}`))).toBe(true);
  });

  it('every address of the manifest is relative, so one build serves any BASE_PATH', () => {
    const m = JSON.parse(manifestOf(tokens));
    for (const url of [m.id, m.start_url, m.scope, ...m.icons.map((i) => i.src)]) expect(url).not.toMatch(/^\/|:\/\//);
    expect(m.icons.some((i) => i.purpose === 'maskable')).toBe(true);
    expect(m.display).toBe('standalone');
  });

  it('the maskable icon fills its square; the plain one is rounded', () => {
    expect(iconSvg(tokens, { maskable: true })).not.toContain('rx=');
    expect(iconSvg(tokens)).toContain('rx="22"');
  });
});
