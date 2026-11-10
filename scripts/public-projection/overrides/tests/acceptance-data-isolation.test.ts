import { readdirSync } from 'node:fs';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { acceptanceHostCookie } from '../scripts/acceptance/desktop-owner.mjs';
import { expect, it } from 'vitest';

it('keeps retired shared-database probes out of the acceptance entry points', () => {
  const entries = readdirSync(resolve('scripts/acceptance'));
  expect(
    entries.filter((name) => name.startsWith('p19-live-batch') || name === 'standard-mcp-live.mjs')
  ).toEqual([]);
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
