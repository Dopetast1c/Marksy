import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lanAddress } from './smoke-lan.mjs';

// `pnpm smoke:offline [--url <address>]` (build-plan M8): the installed app's offline mode, on the fictional demo
// family only. It needs a production build with its service worker and the API behind it: `pnpm dev:lan:https`
// (https://<home-network address>:4173, the default when data/certs/ holds the certificate) or, without
// certificates, `vite build --mode lan` and `vite preview --mode lan` in web/ next to `pnpm dev`, which serve the
// same build over plain http (http://localhost:4173). In a headless browser it signs in, opens Home, Marks and Timetable of the first
// child, goes offline, opens them again from the device, then comes back online, signs out and checks that the data
// stored on the device went with the session. A screenshot of each offline screen lands in data/ui/offline/.

const OUT = fileURLToPath(new URL('../data/ui/offline/', import.meta.url));
/** The demo family is fictional and its password is published (server/src/seed/seed.ts) */
const SEED = { login: 'parent@example.com', password: 'marksy-demo' };

async function main() {
  const args = process.argv.slice(2);
  const certs = existsSync(fileURLToPath(new URL('../data/certs/lan.pem', import.meta.url)));
  const fallback = certs && lanAddress() ? `https://${lanAddress()}:4173` : 'http://localhost:4173';
  const base = (args.includes('--url') ? args[args.indexOf('--url') + 1] : fallback).replace(/\/+$/, '');
  const { chromium } = await import('playwright');
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const log = [];
  const ok = (cond, line) => log.push(`${cond ? 'ok ' : 'BAD'} ${line}`);
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      serviceWorkers: 'allow',
      viewport: { width: 360, height: 780 },
    });
    const page = await context.newPage();
    await page.goto(`${base}/login`);
    await page.locator('input[autocomplete=username], input[name=login], input[type=email]').first().fill(SEED.login);
    await page.locator('input[type=password]').first().fill(SEED.password);
    await page.locator('form button[type=submit]').click();
    await page.waitForURL(/\/(pick|s\/[^/]+)$/, { timeout: 15_000 });
    const me = await (await page.request.get(`${base}/api/auth/me`)).json();
    const kid = me.students?.[0]?.id;
    if (!kid) throw new Error('the demo family has no child: run pnpm db:seed');
    // the worker takes over once it is active; a reload puts this page under it
    const controlled = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return true;
    });
    await page.reload();
    ok(
      controlled && (await page.evaluate(() => !!navigator.serviceWorker.controller)),
      'the service worker controls the page',
    );
    const screens = [`/s/${kid}`, `/s/${kid}/marks`, `/s/${kid}/schedule`];
    for (const path of screens) {
      await page.goto(`${base}${path}`);
      await page.waitForLoadState('networkidle');
    }
    await context.setOffline(true);
    for (const path of screens) {
      await page.goto(`${base}${path}`);
      // isVisible() does not wait: the screen renders from the device a moment after the navigation
      const seen = (locator) =>
        locator
          .waitFor({ state: 'visible', timeout: 10_000 })
          .then(() => true)
          .catch(() => false);
      const header = await seen(page.locator('h1').first());
      const banner = await seen(page.getByRole('status').first());
      const login = page.url().endsWith('/login');
      await page.screenshot({
        path: join(OUT, `${path.split('/').pop() === kid ? 'home' : path.split('/').pop()}.png`),
      });
      ok(header && banner && !login, `offline ${path.replace(kid, ':kid')}: the screen and the age banner`);
    }
    await context.setOffline(false);
    await page.goto(`${base}/more`);
    await page.locator('main button').last().click();
    await page.waitForURL(/\/login$/, { timeout: 15_000 });
    // runs in the page, where `caches` is the browser's
    const kept = await page.evaluate(() => globalThis.caches.has('marksy-api'));
    ok(!kept, 'signing out empties the data stored on the device');
    await context.close();
  } catch (err) {
    log.push(`BAD ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
  } finally {
    await browser.close();
  }
  for (const line of log) console.log(line);
  console.log(`smoke:offline: screenshots in ${OUT}`);
  return log.some((l) => l.startsWith('BAD')) ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main();
