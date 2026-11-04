import { isolatedHostKey } from './helpers/isolated-host-key.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

it('projects application capabilities from the real local entry without replacing the local owner', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-operation-surface-'));
  let runtime: PersonalLocalRuntime | undefined;
  try {
    const path = join(directory, 'local.yaml');
    await writeFile(
      path,
      [
        'logging:',
        '  level: silent',
        'identity:',
        '  mode: local-default',
        '  localOrigin: http://127.0.0.1',
        '  cookieName: keeco_operation_surface_test',
        'personal:',
        `  dataRoot: ${join(directory, 'data')}`,
        'artifacts:',
        `  directory: ${join(directory, 'attachments')}`,
        ''
      ].join('\n')
    );
    runtime = await startPersonalLocal(await loadConfig(path), { hostKey: isolatedHostKey() });
    const bootstrap = await runtime.owners.bootstrap({
      ip: '127.0.0.1',
      userAgent: 'isolated-operation-test'
    });
    const headers = {
      host: '127.0.0.1',
      cookie: `keeco_operation_surface_test=${bootstrap.token}`
    };
    for (const url of ['/api/v1/me', '/api/center/v1/me']) {
      const response = await runtime.app.inject({ url, headers });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        productSurface: 'application',
        kind: 'local-owner',
        ownerId: bootstrap.owner.ownerId
      });
    }
    const again = await runtime.owners.bootstrap({
      ip: '127.0.0.1',
      userAgent: 'isolated-operation-test'
    });
    expect(again.owner.ownerId).toBe(bootstrap.owner.ownerId);
  } finally {
    try {
      await runtime?.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});
