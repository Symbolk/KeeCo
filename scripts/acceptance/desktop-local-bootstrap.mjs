// Real Electron main, its managed Node child, isolated profile, SQLite and cookie.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { desktopOwner } from './desktop-owner.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

const root = await mkdtemp(join(tmpdir(), 'keeco-desktop-bootstrap-'));
const executable = process.argv[2];
let desktop;
try {
  let firstOwner;
  for (const path of ['/api/v1/auth/local-host', '/api/v1/auth/local-default']) {
    desktop = await _electron.launch({
      ...(executable ? { executablePath: resolve(executable) } : {}),
      args: [
        ...(!executable ? [resolve('apps/desktop'), '--node-binary', process.execPath] : []),
        '--data-root',
        join(root, 'data'),
        '--user-data-dir=' + join(root, 'profile'),
        '--acceptance',
        '--no-tray'
      ],
      timeout: 60_000
    });
    const page = await desktop.firstWindow({ timeout: 90_000 });
    await page.waitForURL((url) => url.protocol === 'http:', { timeout: 60_000 });
    const origin = new URL(page.url()).origin;
    for (const alias of ['/api/v1/auth/local-host', '/api/v1/auth/local-default']) {
      const denied = await fetch(origin + alias, {
        method: 'POST',
        headers: { origin, 'x-keeco-local-bootstrap': '1', 'x-keeco-local-proof': 'forged' }
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get('set-cookie'), null);
    }
    // Clear only this run's isolated cookie jar to exercise cold issuance on both launches.
    await desktop.context().clearCookies();
    const { identity } = await desktopOwner(page, origin, 'keeco_desktop_acceptance', path);
    firstOwner ??= identity.ownerId;
    assert.equal(identity.ownerId, firstOwner);
    const me = await page.context().request.get(origin + '/api/v1/me');
    assert.equal(me.status(), 200);
    assert.equal((await me.json()).ownerId, firstOwner);
    await desktop.close();
    desktop = undefined;
  }
  console.log('Desktop cold start, restart, both aliases and unauthenticated TCP refusals passed.');
} finally {
  await desktop?.close();
  await rm(root, { recursive: true, force: true });
  if (process.platform === 'darwin') {
    const tag = createHash('sha256').update(join(root, 'data')).digest('hex').slice(0, 16);
    const cleanup = spawnSync('security', [
      'delete-generic-password',
      '-s',
      `KeeCo Acceptance ${tag} Safe Storage`
    ]);
    assert.ok(cleanup.status === 0 || cleanup.status === 44, 'isolated keychain cleanup');
  }
}
