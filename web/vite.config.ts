/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, defineConfig } from 'vite';
import type { Plugin } from 'vite';

// The API runs on 127.0.0.1:3000 (server); the PWA dev server proxies /api so cookies stay same-origin. `pnpm dev`
// listens on this machine only; `pnpm dev:lan` (vite --host) also listens on the home network, so a phone opens
// http://<computer-ip>:5173 and everything, /api included, goes through this one port (README, "Testing on a phone").
// xfwd: the proxy appends the device's own address to X-Forwarded-For, and the API (trust proxy: loopback) takes that
// one, so each device has its own login limit and no client can claim another address.
const api = { target: 'http://127.0.0.1:3000', xfwd: true };

// the app's version, as More (tabs.more) shows it (more.readOnly), and the project's page, where the app links to its docs and to
// the translation form: the root package.json's, one place for the whole workspace; an image build passes its own
// MARKSY_VERSION, the same one the server reports
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
  repository: string;
};
const version = process.env.MARKSY_VERSION?.trim() || pkg.version;

/**
 * The production build's base: a placeholder the web container replaces with BASE_PATH when it starts, so one image
 * serves the root and any path (docker/web/entrypoint.sh). Development and tests run at the root.
 */
export const BASE_PLACEHOLDER = '/__MARKSY_BASE__/';

const define = { __MARKSY_VERSION__: JSON.stringify(version), __MARKSY_REPO__: JSON.stringify(pkg.repository) };

/**
 * The service worker (src/sw.ts, build-plan M8) as dist/sw.js: one self-contained classic script, built after the app
 * in a build of its own, so it never imports a chunk the app shares (a classic worker cannot import). It sits at the
 * root of the app, so its scope is the whole app under any BASE_PATH; Caddy serves it with no-cache like the page.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'marksy-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    async closeBundle() {
      await build({
        configFile: false,
        logLevel: 'warn',
        define,
        build: {
          outDir,
          emptyOutDir: false,
          copyPublicDir: false,
          lib: { entry: fileURLToPath(new URL('./src/sw.ts', import.meta.url)), formats: ['iife'], name: 'marksySw' },
          rollupOptions: { output: { entryFileNames: 'sw.js' } },
        },
      });
    },
  };
}

/**
 * `pnpm dev:lan:https` (README, "On a phone in the home network"): a production build at the root, served by
 * `vite preview` over https with a certificate the developer made with mkcert into data/certs/ (never committed),
 * so a phone can install the app and use it offline. Null when the files are not there.
 */
const LAN_CERT = new URL('../data/certs/', import.meta.url);
function lanHttps() {
  try {
    return {
      cert: readFileSync(new URL('lan.pem', LAN_CERT)),
      key: readFileSync(new URL('lan-key.pem', LAN_CERT)),
    };
  } catch {
    return null;
  }
}

export default defineConfig(({ command, mode }) => ({
  // the image's build takes the placeholder; the https build for a phone runs at the root
  base: command === 'build' && mode !== 'lan' ? BASE_PLACEHOLDER : '/',
  // every asset a file of its own: the production policy allows fonts and pictures from this origin only, never as
  // inlined data (docker/web/web.Caddyfile)
  build: { assetsInlineLimit: 0 },
  plugins: [react(), tailwindcss(), serviceWorker()],
  define,
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': api },
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: { '/api': api },
    ...(mode === 'lan' ? { host: true, https: lanHttps() ?? undefined } : {}),
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // half the cores: with one jsdom per core, a screen under the full `pnpm check` could take longer than the one
    // second a findBy waits, and a test failed on the machine's load (never fixed with a longer timeout)
    maxWorkers: '50%',
  },
}));
