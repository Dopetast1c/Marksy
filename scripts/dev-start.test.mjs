import { describe, expect, it } from 'vitest';
import { holderFrom, portsOf, verdict } from './dev-start.mjs';

const closed = { web: false, api: false };
const none = { web: null, api: null };

describe('verdict', () => {
  it('free ports: start', () => {
    expect(verdict({ mode: 'dev', open: closed, ours: false, holders: none, address: null })).toEqual({
      start: true,
      code: 0,
      message: null,
    });
  });

  it('our app already answers: the address smoke:lan uses, exit 0', () => {
    const open = { web: true, api: true };
    expect(verdict({ mode: 'dev:lan', open, ours: true, holders: none, address: '192.168.1.20' })).toEqual({
      start: false,
      code: 0,
      message: 'dev:lan is already running: http://192.168.1.20:5173',
    });
    expect(verdict({ mode: 'dev', open, ours: true, holders: none, address: '192.168.1.20' }).message).toBe(
      'dev is already running: http://localhost:5173',
    );
  });

  it('another program holds a port: which port and which process, exit 1', () => {
    const v = verdict({
      mode: 'dev',
      open: { web: false, api: true },
      ours: false,
      holders: { web: null, api: '4242' },
    });
    expect(v).toEqual({ start: false, code: 1, message: 'dev cannot start: port 3000 is held by process 4242' });
    const both = verdict({
      mode: 'dev',
      open: { web: true, api: true },
      ours: false,
      holders: { web: '7', api: null },
    });
    expect(both.message).toBe('dev cannot start: port 5173 is held by process 7; port 3000 is held by another program');
  });

  it('dev:lan:https uses the preview port 4173', () => {
    const v = verdict({ mode: 'dev:lan:https', open: { web: true, api: false }, ours: false, holders: none });
    expect(v.message).toBe('dev:lan:https cannot start: port 4173 is held by another program');
    expect(portsOf('dev:lan:https')).toEqual({ web: 4173, api: 3000 });
  });
});

describe('holderFrom', () => {
  it('reads the listening process from netstat on Windows', () => {
    const out = [
      'Active Connections',
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1100',
      '  TCP    127.0.0.1:3000         0.0.0.0:0              LISTENING       4242',
      '  TCP    127.0.0.1:53000        127.0.0.1:3000         ESTABLISHED     900',
    ].join('\r\n');
    expect(holderFrom(out, 3000, 'win32')).toBe('4242');
    expect(holderFrom(out, 5173, 'win32')).toBeNull();
  });

  it('reads the process id from lsof elsewhere', () => {
    expect(holderFrom('3141\n', 5173, 'linux')).toBe('3141');
    expect(holderFrom('', 5173, 'darwin')).toBeNull();
  });
});
