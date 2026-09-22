import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { registerResidualRoutes } from '../apps/api/src/residual.js';
import { registerLongtailRoutes } from '../apps/api/src/longtail.js';

/**
 * Agent-center residual + long-tail surface against real PostgreSQL: the
 * catalog reads answer pages, unimplemented commands explicitly fail,
 * grants/update 404s an unknown grant, grants/upgrade refuses, and
 * launch + sandbox-package install answer the documented bounded 503.
 * Live-stack verification of the same contract lives in
 * scripts/acceptance/p19-live-batch17-agent-center.mjs.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('agent-center residual + long-tail surface (PostgreSQL)', () => {
  it('serves the catalog reads, write receipts and honest boundaries', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool: Pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);

    const app: FastifyInstance = Fastify({ logger: false });
    const options = {
      pool,
      resolveActor: () => ({ tenantId: 'local', userId: 'usr-agent-center-test' }),
      authorize: async () => true
    };
    registerResidualRoutes(app, options);
    registerLongtailRoutes(app, options);
    cleanup.push(() => app.close());
    await app.ready();

    for (const path of ['/api/v1/agent-center/agents', '/api/v1/agent-center/releases']) {
      const response = await app.inject({ url: path });
      expect(response.statusCode).toBe(200);
      expect(Array.isArray(response.json().data)).toBe(true);
    }
    const grants = await app.inject({ url: '/api/v1/agent-center/grants' });
    expect(grants.statusCode).toBe(200);
    expect(Array.isArray(grants.json().data)).toBe(true);

    const favorite = await app.inject({
      method: 'POST',
      url: '/api/self/v1/agent-center/agents/favorite/update',
      payload: { agentId: 'it-agent', favorite: true }
    });
    expect(favorite.statusCode).toBe(501);
    expect(favorite.json().error.code).toBe('business_operation_not_implemented');

    const releaseGrant = await app.inject({
      method: 'POST',
      url: '/api/v1/agent-center/releases/grants',
      payload: { releaseId: 'it-release' }
    });
    expect(releaseGrant.statusCode).toBe(501);
    expect(releaseGrant.json().error.code).toBe('business_operation_not_implemented');

    const grantUpdate = await app.inject({
      method: 'POST',
      url: '/api/v1/agent-center/grants/update',
      payload: { id: 'grant_absent_it', enabled: false }
    });
    expect(grantUpdate.statusCode).toBe(404);
    const grantUpgrade = await app.inject({
      method: 'POST',
      url: '/api/v1/agent-center/grants/upgrade',
      payload: { id: 'grant_absent_it' }
    });
    expect(grantUpgrade.statusCode).toBe(501);
    expect(grantUpgrade.json().error.code).toBe('business_operation_not_implemented');

    const launch = await app.inject({
      method: 'POST',
      url: '/api/self/v1/agent-center/agents/launch',
      payload: { agentId: 'it-agent' }
    });
    expect(launch.statusCode).toBe(503);
    expect(launch.json().error.code).toBe('agent_launch_unavailable');

    const install = await app.inject({
      method: 'POST',
      url: '/api/v1/agent-center/sandbox-packages/install',
      payload: { packageKey: 'it-package' }
    });
    expect(install.statusCode).toBe(503);
    expect(install.json().error.code).toBe('sandbox_package_install_unavailable');
  });
});
