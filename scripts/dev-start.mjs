import { execFileSync, spawn } from 'node:child_process';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';
import { lanAddress } from './smoke-lan.mjs';

// `pnpm dev` and `pnpm dev:lan` start here: before the API (3000) and the PWA (5173) start, their ports are checked.
// When our own app already answers on 5173 (the PWA, and /api/health through its proxy), the command says where and ends
// with 0 instead of a stack trace; when another program holds a port, it names the port and the process id holding it
// and ends with 1. Otherwise both start as before (pnpm --parallel ... dev|dev:lan).

export const PORTS = { web: 5173, api: 3000 };

/**
 * What to do from what the ports answer: `open` per port, `ours` when the app answers /api/health through 5173,
 * `holders` the process id per open port (or null when unknown). Pure, for the tests.
 */
export function verdict({ mode, open, ours, holders, address }) {
  if (ours) {
    const where = mode === 'dev:lan' && address ? address : 'localhost';
    return { start: false, code: 0, message: `${mode} is already running: http://${where}:${PORTS.web}` };
  }
  const held = Object.entries(PORTS).filter(([name]) => open[name]);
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
  const mode = process.argv[2] === 'dev:lan' ? 'dev:lan' : 'dev';
  const open = { web: await isOpen(PORTS.web), api: await isOpen(PORTS.api) };
  const ours = open.web && (await answersHealth());
  const holders = {
    web: open.web && !ours ? holder(PORTS.web) : null,
    api: open.api && !ours ? holder(PORTS.api) : null,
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
