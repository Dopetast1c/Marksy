import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';
import { lanAddress } from './smoke-lan.mjs';

// `pnpm dev` and `pnpm dev:lan` start here: before the API (3000) and the PWA (5173) start, their ports are checked.
// When our own app already answers on 5173 (the PWA, and /api/health through its proxy), the command says where and ends
// with 0 instead of a stack trace; when another program holds a port, it names the port and the process id holding it
// and ends with 1. Otherwise both start as before (pnpm --parallel ... dev|dev:lan).

export const PORTS = { web: 5173, api: 3000 };

// `pnpm dev:lan:https` (build-plan M8): a production build of the PWA over https on the home network, so a phone can
// install it and open it offline; `vite preview` on 4173 with a certificate made by mkcert into data/certs/
export const HTTPS_PORT = 4173;
const CERTS = new URL('../data/certs/', import.meta.url);
export const CERT_HELP = [
  'dev:lan:https needs a certificate the phone trusts, made once with mkcert (https://github.com/FiloSottile/mkcert):',
  '  mkcert -install',
  '  mkcert -cert-file data/certs/lan.pem -key-file data/certs/lan-key.pem <this computer’s address> localhost',
  'then install mkcert’s root certificate on the phone (mkcert -CAROOT shows where it is); README, "On a phone".',
].join('\n');

/** The ports a mode uses */
export const portsOf = (mode) => (mode === 'dev:lan:https' ? { web: HTTPS_PORT, api: PORTS.api } : PORTS);

/**
 * What to do from what the ports answer: `open` per port, `ours` when the app answers /api/health through 5173,
 * `holders` the process id per open port (or null when unknown). Pure, for the tests.
 */
export function verdict({ mode, open, ours, holders, address }) {
  const ports = portsOf(mode);
  if (ours) {
    const where = mode !== 'dev' && address ? address : 'localhost';
    const scheme = mode === 'dev:lan:https' ? 'https' : 'http';
    return { start: false, code: 0, message: `${mode} is already running: ${scheme}://${where}:${ports.web}` };
  }
  const held = Object.entries(ports).filter(([name]) => open[name]);
  if (!held.length) return { start: true, code: 0, message: null };
  const lines = held.map(([name, port]) => {
    const pid = holders[name];
    return `port ${port} is held by ${pid ? `process ${pid}` : 'another program'}`;
  });
  return { start: false, code: 1, message: `${mode} cannot start: ${lines.join('; ')}` };
}

/** The process listening on a port, from `netstat -ano` (Windows) or `lsof` output; null when not found */
export function holderFrom(output, port, platform) {
  if (platform === 'win32') {
    for (const line of output.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      // Proto  Local Address  Foreign Address  State  PID
      if (cols[0] === 'TCP' && cols[3] === 'LISTENING' && cols[1]?.endsWith(`:${port}`)) return cols[4] ?? null;
    }
    return null;
  }
  return (
    output
      .split(/\r?\n/)
      .find((l) => /^\d+$/.test(l.trim()))
      ?.trim() ?? null
  );
}

const isOpen = (port) =>
  new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });

async function answersHealth() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORTS.web}/api/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

function holder(port) {
  try {
    const output =
      process.platform === 'win32'
        ? execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' })
        : execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
    return holderFrom(output, port, process.platform);
  } catch {
    return null;
  }
}

async function main() {
  const mode = ['dev:lan', 'dev:lan:https'].includes(process.argv[2]) ? process.argv[2] : 'dev';
  if (mode === 'dev:lan:https' && !['lan.pem', 'lan-key.pem'].every((f) => existsSync(new URL(f, CERTS)))) {
    console.error(CERT_HELP);
    process.exit(1);
  }
  const ports = portsOf(mode);
  const open = { web: await isOpen(ports.web), api: await isOpen(ports.api) };
  // the https preview is not asked: Node does not trust the mkcert root; an open port is reported as held
  const ours = mode !== 'dev:lan:https' && open.web && (await answersHealth());
  const holders = {
    web: open.web && !ours ? holder(ports.web) : null,
    api: open.api && !ours ? holder(ports.api) : null,
  };
  const next = verdict({ mode, open, ours, holders, address: lanAddress() });
  if (!next.start) {
    (next.code ? console.error : console.log)(next.message);
    process.exit(next.code);
  }
  const child = spawn('pnpm', ['--parallel', '--filter', '@marksy/server', '--filter', '@marksy/web', mode], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
