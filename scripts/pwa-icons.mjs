import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The installed app's manifest and icons (build-plan M8), made from docs/tokens.json so their colours follow the
// tokens like everything else: `pnpm pwa:icons` writes web/public/manifest.webmanifest, web/public/icons/icon.svg and
// the PNG sizes the platforms ask for, drawn from that SVG by the browser of Playwright. A test fails when the manifest
// or the SVG no longer follows the tokens; the PNGs are drawn again with them.

const TOKENS = new URL('../docs/tokens.json', import.meta.url);
const PUBLIC = new URL('../web/public/', import.meta.url);

/** The colours the icon and the manifest use: the light theme's accent, surface and background */
export function colours(tokens) {
  const light = tokens.color.light;
  return { accent: light.accent, surface: light.surface, bg: light.bg };
}

/**
 * The icon: an M drawn as one line on the accent. `maskable` fills the whole square and keeps the line inside the
 * middle 60 %, where every platform's mask leaves it whole; the plain icon is a rounded square with a larger line.
 */
export function iconSvg(tokens, { maskable = false, size = 512 } = {}) {
  const c = colours(tokens);
  const shape = maskable
    ? `<rect width="100" height="100" fill="${c.accent}"/>`
    : `<rect width="100" height="100" rx="22" fill="${c.accent}"/>`;
  const line = maskable ? 'M34 64V37l16 17 16-17v27' : 'M27 70V31l23 25 23-25v39';
  const width = maskable ? 7 : 9;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}">`,
    shape,
    `<path d="${line}" fill="none" stroke="${c.surface}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`,
    '</svg>',
    '',
  ].join('\n');
}

/** The web app manifest; every address is relative to it, so one file serves the root and any BASE_PATH */
export function manifestOf(tokens) {
  const c = colours(tokens);
  return `${JSON.stringify(
    {
      name: 'Marksy',
      short_name: 'Marksy',
      description: 'School marks, timetable and homework of your children',
      id: './',
      start_url: './',
      scope: './',
      display: 'standalone',
      background_color: c.bg,
      theme_color: c.bg,
      icons: [
        { src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    null,
    2,
  )}\n`;
}

/** The PNG files: name, size, maskable */
export const PNGS = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['maskable-512.png', 512, true],
  // iOS takes its own, square, and rounds it itself
  ['apple-touch-icon.png', 180, true],
];

async function main() {
  const tokens = JSON.parse(readFileSync(TOKENS, 'utf8'));
  const icons = new URL('icons/', PUBLIC);
  mkdirSync(icons, { recursive: true });
  writeFileSync(new URL('manifest.webmanifest', PUBLIC), manifestOf(tokens));
  writeFileSync(new URL('icon.svg', icons), iconSvg(tokens));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    for (const [name, size, maskable] of PNGS) {
      const page = await browser.newPage({ viewport: { width: size, height: size } });
      await page.setContent(`<html><body style="margin:0">${iconSvg(tokens, { maskable, size })}</body></html>`);
      await page.screenshot({ path: fileURLToPath(new URL(name, icons)), omitBackground: true });
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log(`pwa:icons: manifest.webmanifest, icons/icon.svg and ${PNGS.length} PNG files in web/public`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
