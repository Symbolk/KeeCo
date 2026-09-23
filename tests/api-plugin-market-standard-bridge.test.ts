import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import {
  PLUGIN_SCHEMA,
  MCP_SCHEMA,
  parseAgentPluginPackage,
  toStandardPackageSupply
} from '@keeco/imports';
import {
  PgPluginPlatformStore,
  StandardPluginService,
  type StandardResourceOwner
} from '@keeco/plugin-platform';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { registerPluginMarketLifecycle } from '../apps/api/src/plugin-market-lifecycle.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function supply(packageKey: string) {
  const files = [
    {
      path: 'plugin.json',
      content: Buffer.from(JSON.stringify({ $schema: PLUGIN_SCHEMA, name: packageKey }))
    },
    {
      path: 'mcp.json',
      content: Buffer.from(
        JSON.stringify({
          $schema: MCP_SCHEMA,
          mcpServers: { probe: { type: 'streamable-http', url: 'https://example.invalid/mcp' } }
        })
      )
    }
  ];
  const parsed = parseAgentPluginPackage({ market: 'agent-plugins', files });
  if (!parsed.ok) throw new Error(parsed.error);
  return toStandardPackageSupply(parsed.pkg);
}

async function exercise(
  pool: Pool,
  standard: StandardPluginService,
  live: Set<string>,
  ownerFailure: { enabled: boolean }
) {
  const actor = { tenantId: `bridge-${randomBytes(5).toString('hex')}`, userId: 'operator' };
  const revision = await standard.importPackage(
    { tenantId: actor.tenantId, subjectId: actor.userId, subjectKind: 'user' },
    supply(`probe-${actor.tenantId}`),
    'import-probe'
  );
  const app = Fastify();
  cleanup.push(() => app.close());
  let current = actor;
  registerPluginMarketLifecycle(app, {
    pool,
    standard,
    isOwnedReady: (id) => live.has(id),
    authorize: async () => true,
    resolveActor: () => current
  });
  await app.ready();
  const call = async (method: 'GET' | 'POST', url: string, payload?: unknown, key?: string) => {
    if (payload === undefined) return app.inject({ method, url });
    return app.inject({
      method,
      url,
      payload: JSON.stringify(payload),
      headers: {
        'content-type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {})
      }
    });
  };

  const installable = await call('GET', '/api/v1/plugin-market/installable');
  expect(installable.statusCode).toBe(200);
  expect(installable.json().data).toMatchObject([
    { releaseHandle: `standard:${revision.packageId}`, packageKey: revision.packageKey }
  ]);

  const installed = await call(
    'POST',
    '/api/v1/plugin-market/installations',
    { releaseHandle: `standard:${revision.packageId}`, scope: { kind: 'tenant' } },
    'install-probe'
  );
  expect(installed.statusCode).toBe(200);
  expect(installed.json().state).toBe('succeeded');
  const id = installed.json().installationHandle as string;
  const replay = await call(
    'POST',
    '/api/v1/plugin-market/installations',
    { releaseHandle: `standard:${revision.packageId}`, scope: { kind: 'tenant' } },
    'install-probe'
  );
  expect(replay.json().installationHandle).toBe(id);
  const listed = await call(
    'GET',
    `/api/v1/plugin-market/packages?limit=10&tenantId=${actor.tenantId}`
  );
  expect(listed.json().data).toMatchObject([
    { installationHandle: id, activation: { status: 'inactive' } }
  ]);
  expect(
    (await call('GET', '/api/v1/plugin-market/packages?tenantId=other-tenant')).statusCode
  ).toBe(403);
  expect(
    (await call('GET', `/api/v1/plugin-market/packages/detail?installationHandle=${id}`)).statusCode
  ).toBe(200);
  const invalidSource = await call(
    'POST',
    '/api/v1/plugin-market/installations',
    { releaseHandle: 'unbound-market-release', scope: { kind: 'tenant' } },
    'unbound'
  );
  expect(invalidSource.statusCode).toBe(503);

  current = { tenantId: 'other-tenant', userId: 'other' };
  expect((await call('GET', '/api/v1/plugin-market/packages')).json().data).toEqual([]);
  expect(
    (await call('GET', `/api/v1/plugin-market/packages/detail?installationHandle=${id}`)).statusCode
  ).toBe(404);
  current = actor;

  const enabled = await call(
    'POST',
    '/api/v1/plugin-market/activations',
    { installationHandle: id },
    'enable-probe'
  );
  expect(enabled.statusCode).toBe(200);
  expect(enabled.json().state).toBe('succeeded');
  const activationReplay = await call(
    'POST',
    '/api/v1/plugin-market/activations',
    { installationHandle: id },
    'enable-probe'
  );
  expect(activationReplay.statusCode).toBe(200);
  expect(activationReplay.json().reused).toBe(true);
  expect(activationReplay.json().operationHandle).toBe(enabled.json().operationHandle);
  expect(
    (
      await call(
        'POST',
        '/api/v1/plugin-market/activations',
        { installationHandle: 'pi_other' },
        'enable-probe'
      )
    ).statusCode
  ).toBe(409);
  const active = (await call('GET', '/api/v1/plugin-market/packages')).json().data[0];
  expect(active.activation.status).toBe('active');
  expect(active.activation.leaseHandle).toBe(id);
  live.clear();
  const stale = (await call('GET', '/api/v1/plugin-market/packages')).json().data[0];
  expect(stale.activation.status).toBe('unavailable');
  const rejected = await call('POST', '/api/v1/plugin-market/activations/revocations', {
    leaseHandle: id,
    expectedRecordDigest: 'sha256:' + '0'.repeat(64),
    reason: 'test'
  });
  expect(rejected.statusCode).toBe(409);
  const disabled = await call('POST', '/api/v1/plugin-market/activations/revocations', {
    leaseHandle: id,
    expectedRecordDigest: stale.activation.recordDigest,
    reason: 'test'
  });
  expect(disabled.statusCode).toBe(200);
  const inactive = (await call('GET', '/api/v1/plugin-market/packages')).json().data[0];
  expect(inactive.activation.status).toBe('inactive');
  const replayAfterDisable = await call(
    'POST',
    '/api/v1/plugin-market/activations',
    { installationHandle: id },
    'enable-probe'
  );
  expect(replayAfterDisable.statusCode).toBe(200);
  expect(replayAfterDisable.json().reused).toBe(true);
  expect(
    (await call('GET', '/api/v1/plugin-market/packages')).json().data[0].activation.status
  ).toBe('inactive');
  const retired = await call(
    'POST',
    '/api/v1/plugin-market/installations/retirements',
    {
      installationHandle: id,
      expectedControlDigest: inactive.evidence.installationControlDigest
    },
    'retire-probe'
  );
  expect(retired.statusCode).toBe(200);
  expect((await call('GET', '/api/v1/plugin-market/packages')).json().data).toEqual([]);

  const reinstalled = await call(
    'POST',
    '/api/v1/plugin-market/installations',
    { releaseHandle: `standard:${revision.packageId}`, scope: { kind: 'tenant' } },
    'install-failing-owner'
  );
  expect(reinstalled.statusCode).toBe(200);
  const failingId = reinstalled.json().installationHandle as string;
  ownerFailure.enabled = true;
  const failedActivation = await call(
    'POST',
    '/api/v1/plugin-market/activations',
    { installationHandle: failingId },
    'enable-failing-owner'
  );
  expect(failedActivation.statusCode).toBe(503);
  expect(failedActivation.json().code).toBe('plugin_activation_operation_unavailable');
  const failed = (await call('GET', '/api/v1/plugin-market/packages')).json().data[0];
  expect(failed.activation).toMatchObject({
    status: 'unavailable',
    leaseHandle: failingId,
    unavailableReason: 'activation_failed'
  });
  expect(
    (
      await call(
        'POST',
        '/api/v1/plugin-market/activations',
        { installationHandle: failingId },
        'enable-again-before-cleanup'
      )
    ).statusCode
  ).toBe(409);
  const cleaned = await call('POST', '/api/v1/plugin-market/activations/revocations', {
    leaseHandle: failingId,
    expectedRecordDigest: failed.activation.recordDigest,
    reason: 'clean failed activation'
  });
  expect(cleaned.statusCode).toBe(200);
  const cleanedPackage = (await call('GET', '/api/v1/plugin-market/packages')).json().data[0];
  expect(cleanedPackage.activation.status).toBe('inactive');
}

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('standard package market bridge (PostgreSQL)', () => {
  it('persists market operations through the standard platform tables', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const schema = `market_bridge_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...fileConfig.database, schema }, () => {});
    cleanup.push(() => pool.end());
    cleanup.push(() => pool.query(`DROP SCHEMA "${schema}" CASCADE`));
    await migrate(pool, resolve('migrations'), schema);
    const live = new Set<string>();
    const ownerFailure = { enabled: false };
    const owner: StandardResourceOwner = {
      acquire: async (context) => {
        if (ownerFailure.enabled) throw new Error('synthetic owner outage');
        const resourceId = `resource:${context.acquisitionKey}`;
        live.add(resourceId);
        return { resourceId, acquisitionKey: context.acquisitionKey };
      },
      release: async (context) => {
        live.delete(`resource:${context.acquisitionKey}`);
      }
    };
    const standard = new StandardPluginService(new PgPluginPlatformStore(pool), {
      artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
      authority: { authorize: async () => true },
      owners: { 'mcp-server': owner }
    });
    await exercise(pool, standard, live, ownerFailure);
    expect(
      (await pool.query('SELECT count(*)::int AS count FROM plugin_standard_controls')).rows[0]
        ?.count
    ).toBe(2);
  });
});
