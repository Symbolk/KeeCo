import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

/** The plugin market mounts with PostgreSQL and refuses anonymous callers. */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('plugin market full surface without a database', () => {
  it('leaves every endpoint unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const [method, url] of [
      ['GET', '/api/v1/plugin-market/offers'],
      ['GET', '/api/v1/plugin-market/catalog'],
      ['POST', '/api/v1/plugin-market/imports'],
      ['GET', '/api/v1/plugin-market/installable'],
      ['POST', '/api/v1/plugin-market/activations'],
      ['GET', '/api/v1/plugin-market/remote-deployments']
    ] as const) {
      const response = await built.app.inject({ method, url });
      expect(response.statusCode).toBe(404);
    }
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('plugin market full surface with a database', () => {
  it('registers the catalog but requires authentication', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const built = await buildApp(
      configSchema.parse({ logging: { level: 'silent' }, database: fileConfig.database })
    );
    cleanup.push(() => built.app.close());
    const response = await built.app.inject({ url: '/api/v1/plugin-market/offers' });
    expect(response.statusCode).toBe(401);
  });
});
