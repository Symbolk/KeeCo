import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

/** Plugin source policy mounts with PostgreSQL and refuses anonymous callers. */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('plugin market sources wiring without a database', () => {
  it('leaves the surface unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/v1/plugin-market/sources' })).statusCode).toBe(404);
    expect(
      (await built.app.inject({ method: 'POST', url: '/api/v1/plugin-market/sources/policy' }))
        .statusCode
    ).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('plugin market sources with a database', () => {
  it('registers the source policy but requires authentication', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const built = await buildApp(
      configSchema.parse({ logging: { level: 'silent' }, database: fileConfig.database })
    );
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/v1/plugin-market/sources' })).statusCode).toBe(401);
  });
});
