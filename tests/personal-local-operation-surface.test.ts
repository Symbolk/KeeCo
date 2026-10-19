import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

it('projects application capabilities from the real local entry without replacing the account', async () => {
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
        ''
      ].join('\n')
    );
    runtime = await startPersonalLocal(await loadConfig(path));
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-operation-test'
    });
    const headers = {
      host: '127.0.0.1',
      cookie: `keeco_operation_surface_test=${bootstrap.login.token}`
    };
    for (const url of ['/api/v1/me', '/api/center/v1/me']) {
      const response = await runtime.app.inject({ url, headers });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        productSurface: 'application',
        accountId: bootstrap.login.principal.authentication.accountId
      });
    }
    const again = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-operation-test'
    });
    expect(again.login.principal.authentication.accountId).toBe(
      bootstrap.login.principal.authentication.accountId
    );
  } finally {
    try {
      await runtime?.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});
