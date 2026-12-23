import { describe, expect, it } from 'vitest';
import { dockerNetwork } from './migration-compat.mjs';

const env = {
  DATABASE_URL: 'postgres://localhost:5434/marksy_compat',
  PORT: '3199',
  HOST: '127.0.0.1',
};

describe('migration compat: the container network', () => {
  it('uses the host network on Linux, as CI does', () => {
    const args = dockerNetwork(env, 'linux');
    expect(args.slice(0, 2)).toEqual(['--network', 'host']);
    expect(args).toContain(`DATABASE_URL=${env.DATABASE_URL}`);
    expect(args).toContain('HOST=127.0.0.1');
  });

  it('publishes the port and reaches the database through the Docker Desktop host elsewhere', () => {
    const args = dockerNetwork(env, 'win32');
    expect(args).not.toContain('--network');
    expect(args.slice(0, 2)).toEqual(['-p', '127.0.0.1:3199:3199']);
    expect(args).toContain('DATABASE_URL=postgres://host.docker.internal:5434/marksy_compat');
    expect(args).toContain('HOST=0.0.0.0');
  });
});
