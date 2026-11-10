import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { registerTenantRoutes } from '../apps/api/src/tenants.js';
import { registerOpsRoutes } from '../apps/api/src/ops.js';

/**
 * Tenants + ops center surfaces against real PostgreSQL: the tenant
 * lifecycle (create/list/update/suspend), governance config and quota
 * round-trips (first quota read materializes the default row), the five ops
 * read projections, and the ops action → audit-trail write/read-back loop.
 * Live-stack verification of the same contract lives in
 * 873f8bd83:scripts/acceptance/p19-live-batch9-tenants-ops.mjs.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

async function makeApp(pool: Pool): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const options = {
    pool,
    authorize: async () => true,
    resolveActor: () => ({ tenantId: 'local', userId: 'usr-tenants-ops-test' })
  };
  registerTenantRoutes(app, options);
  registerOpsRoutes(app, options);
  cleanup.push(() => app.close());
  await app.ready();
  return app;
}

describePg('tenants + ops center surfaces (PostgreSQL)', () => {
  it('serves the tenant lifecycle with governance and quota round-trips', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool: Pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);
    const app = await makeApp(pool);
    const runId = randomBytes(4).toString('hex');

    const created = await app.inject({
      method: 'POST',
      url: '/api/center/v1/tenants',
      payload: { name: `it-tenant-${runId}` }
    });
    expect(created.statusCode).toBe(201);
    const tenantId = created.json().id as string;
    expect(tenantId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    // D7: the center-surface creation path always lands organization tenants.
    expect(created.json().kind).toBe('organization');

    const listed = await app.inject({ url: '/api/center/v1/tenants' });
    expect(listed.statusCode).toBe(200);
    const listedTenant = (listed.json().data as { id: string; kind: string }[]).find(
      (tenant) => tenant.id === tenantId
    );
    expect(listedTenant?.kind).toBe('organization');

    const updated = await app.inject({
      method: 'POST',
      url: `/api/center/v1/tenants/update?id=${tenantId}`,
      payload: { name: `it-tenant-${runId}-renamed`, plan: 'enterprise' }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      name: `it-tenant-${runId}-renamed`,
      plan: 'enterprise'
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/center/v1/tenants/update',
          payload: { name: 'x' }
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/center/v1/tenants/update?id=tnt_absent_it',
          payload: { name: 'x' }
        })
      ).statusCode
    ).toBe(404);

    const governance = await app.inject({
      url: `/api/center/v1/tenants/governance-config?id=${tenantId}`
    });
    expect(governance.statusCode).toBe(200);
    expect(governance.json().tenantId).toBe(tenantId);
    expect(governance.json().kind).toBe('organization');
    const governanceUpdate = await app.inject({
      method: 'POST',
      url: `/api/center/v1/tenants/governance-config/update?id=${tenantId}`,
      payload: { region: 'it-region', dataRetentionDays: 90 }
    });
    expect(governanceUpdate.statusCode).toBe(200);
    expect(governanceUpdate.json()).toMatchObject({ region: 'it-region', dataRetentionDays: 90 });
    const governanceAfter = await app.inject({
      url: `/api/center/v1/tenants/governance-config?id=${tenantId}`
    });
    expect(governanceAfter.json().region).toBe('it-region');

    // First quota read materializes the default row; the update persists.
    const quota = await app.inject({ url: `/api/center/v1/tenants/quota?id=${tenantId}` });
    expect(quota.statusCode).toBe(200);
    expect(quota.json().tenantId).toBe(tenantId);
    const quotaUpdate = await app.inject({
      method: 'POST',
      url: `/api/center/v1/tenants/quota/update?id=${tenantId}`,
      payload: { maxUsers: 77, maxInstances: 7, monthlyTokenLimit: 123456789 }
    });
    expect(quotaUpdate.statusCode).toBe(200);
    expect(quotaUpdate.json()).toMatchObject({
      maxUsers: 77,
      maxInstances: 7,
      monthlyTokenLimit: '123456789'
    });
    const quotaAfter = await app.inject({ url: `/api/center/v1/tenants/quota?id=${tenantId}` });
    expect(quotaAfter.json().maxUsers).toBe(77);

    const suspended = await app.inject({
      method: 'POST',
      url: '/api/center/v1/tenants/suspend',
      payload: { id: tenantId }
    });
    expect(suspended.statusCode).toBe(200);
    expect(suspended.json()).toEqual({ id: tenantId, status: 'suspended' });
  });

  it('serves the ops projections and the action → audit-trail loop', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool: Pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);
    const app = await makeApp(pool);
    const runId = randomBytes(4).toString('hex');

    const instances = await app.inject({ url: '/api/center/v1/ops/instances-runtime' });
    expect(instances.statusCode).toBe(200);
    expect(Array.isArray(instances.json().runtimeTabs)).toBe(true);
    expect(Array.isArray(instances.json().instances)).toBe(true);

    const capacity = await app.inject({ url: '/api/center/v1/ops/capacity-scheduling' });
    expect(capacity.statusCode).toBe(200);
    expect(typeof capacity.json().capacity.totalSlots).toBe('number');

    const alerts = await app.inject({ url: '/api/center/v1/ops/observability-alerts' });
    expect(alerts.statusCode).toBe(200);
    expect(typeof alerts.json().summary.totalAlerts).toBe('number');

    const events = await app.inject({ url: '/api/center/v1/ops/runtime-events' });
    expect(events.statusCode).toBe(200);
    expect(Array.isArray(events.json().events)).toBe(true);

    const monitor = await app.inject({ url: '/api/center/v1/ops/service-monitor' });
    expect(monitor.statusCode).toBe(200);
    const services = monitor.json().services as { id: string; status: string }[];
    expect(services.some((service) => service.id === 'api' && service.status === 'healthy')).toBe(
      true
    );
    expect(
      services.some((service) => service.id === 'database' && service.status === 'healthy')
    ).toBe(true);

    const capacityAction = await app.inject({
      method: 'POST',
      url: '/api/center/v1/ops/capacity-scheduling/actions',
      payload: { action: 'it-capacity-probe', resourceId: `it-${runId}`, reason: 'integration' }
    });
    expect(capacityAction.statusCode).toBe(200);
    expect(capacityAction.json().status).toBe('accepted');
    const eventsAction = await app.inject({
      method: 'POST',
      url: '/api/center/v1/ops/runtime-events/actions',
      payload: { action: 'it-events-probe', resourceId: `it-${runId}`, reason: 'integration' }
    });
    expect(eventsAction.statusCode).toBe(200);

    const after = await app.inject({ url: '/api/center/v1/ops/instances-runtime' });
    const audit = after.json().auditTrail as { action: string; resourceId: string }[];
    expect(
      audit.some(
        (entry) => entry.action === 'it-capacity-probe' && entry.resourceId === `it-${runId}`
      )
    ).toBe(true);
    expect(
      audit.some(
        (entry) => entry.action === 'it-events-probe' && entry.resourceId === `it-${runId}`
      )
    ).toBe(true);
  });
});
