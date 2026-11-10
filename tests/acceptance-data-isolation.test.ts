import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { acceptanceHostCookie } from '../scripts/acceptance/desktop-owner.mjs';
import { describe, expect, it } from 'vitest';

const directory = resolve('scripts/acceptance');
const retired = readdirSync(directory).filter(
  (name) => /^p19-live-batch.*\.mjs$/.test(name) || name === 'standard-mcp-live.mjs'
);

describe('shared database acceptance retirement', () => {
  it('guards every historical mutating entry before its other imports', () => {
    expect(retired).toEqual(
      expect.arrayContaining(['p19-live-batch14-gateway-accounts.mjs', 'standard-mcp-live.mjs'])
    );
    for (const name of retired) {
      expect(readFileSync(resolve(directory, name), 'utf8').split('\n')[0]).toBe(
        "import './retired-shared-live-acceptance.mjs';"
      );
    }
  });

  it('rejects execution before fetch, database access, or credential validation', () => {
    const entry = new URL(
      '../scripts/acceptance/p19-live-batch14-gateway-accounts.mjs',
      import.meta.url
    );
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `globalThis.fetch = () => { throw new Error('NETWORK_WAS_CALLED'); }; await import(${JSON.stringify(entry.href)});`
      ],
      { encoding: 'utf8', timeout: 10000 }
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Shared-database acceptance scripts are retired');
    expect(result.stderr).not.toContain('NETWORK_WAS_CALLED');
    expect(result.stderr).not.toContain('KEECO_P19_PASSWORD is required');
  });
});

it('only delivers an isolated test cookie to its recorded loopback origin', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agent-login-live-'));
  const other = await mkdtemp(join(tmpdir(), 'keeco-unrelated-'));
  const origin = 'http://127.0.0.1:4321';
  const data = join(root, 'data');
  const cookie = 'keeco_desktop_acceptance=fixture';
  const file = join(root, 'host.cookie');
  const contents = JSON.stringify({ origin, cookie });
  try {
    await writeFile(file, contents, { mode: 0o600 });
    await writeFile(join(other, 'host.cookie'), contents, { mode: 0o600 });
    await expect(acceptanceHostCookie(data, origin)).resolves.toBe(cookie);
    await expect(acceptanceHostCookie(data, 'https://untrusted.invalid')).rejects.toThrow();
    await expect(acceptanceHostCookie(data, 'http://127.0.0.1:4322')).rejects.toThrow();
    await expect(acceptanceHostCookie(join(other, 'data'), origin)).rejects.toThrow();
    if (process.platform !== 'win32') {
      await rm(file);
      await symlink(join(other, 'host.cookie'), file);
      await expect(acceptanceHostCookie(data, origin)).rejects.toThrow();
    }
  } finally {
    await Promise.all([root, other].map((path) => rm(path, { recursive: true, force: true })));
  }
});
