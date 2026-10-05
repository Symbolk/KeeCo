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
import { registerPluginMarketCatalog } from '../apps/api/src/plugin-market-catalog.js';
import { registerStandardPluginRoutes } from '../apps/api/src/standard-plugin-import.js';
import { reconcileStandardMarketCatalog } from '../apps/api/src/standard-market-catalog-projection.js';
import { registerSkillRoutes } from '../apps/api/src/skill.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function supply(packageKey: string, version?: string) {
  const files = [
    {
      path: 'plugin.json',
      content: Buffer.from(
        JSON.stringify({
          $schema: PLUGIN_SCHEMA,
          name: packageKey,
          ...(version ? { version } : {})
        })
      )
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
  it('admits only an exact same-tenant standard revision and installs from its preview', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const schema = `market_bound_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...fileConfig.database, schema }, () => {});
    cleanup.push(() => pool.end());
    cleanup.push(() => pool.query(`DROP SCHEMA "${schema}" CASCADE`));
    await migrate(pool, resolve('migrations'), schema);
    const standard = new StandardPluginService(new PgPluginPlatformStore(pool), {
      artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
      authority: { authorize: async () => true }
    });
    const actor = { tenantId: `bound-${randomBytes(5).toString('hex')}`, userId: 'operator' };
    const other = { tenantId: `other-${randomBytes(5).toString('hex')}`, userId: 'operator' };
    const identity = (value: typeof actor) => ({
      tenantId: value.tenantId,
      subjectId: value.userId,
      subjectKind: 'user' as const
    });
    const revision = await standard.importPackage(
      identity(actor),
      supply(`probe-${actor.tenantId}`),
      'import-bound'
    );
    const foreign = await standard.importPackage(
      identity(other),
      supply(`probe-${other.tenantId}`),
      'import-other'
    );
    const app = Fastify();
    cleanup.push(() => app.close());
    const options = {
      pool,
      standard,
      authorize: async () => true,
      resolveActor: () => actor
    };
    registerPluginMarketCatalog(app, options);
    registerPluginMarketLifecycle(app, options);
    await app.ready();
    const call = (method: 'GET' | 'POST', url: string, payload?: unknown, key?: string) =>
      app.inject({
        method,
        url,
        ...(payload === undefined
          ? {}
          : {
              payload: JSON.stringify(payload),
              headers: {
                'content-type': 'application/json',
                ...(key ? { 'Idempotency-Key': key } : {})
              }
            })
      });
    const release = (packageId: string, digest: string) => ({
      schemaVersion: 'tlaic.plugin.release/v1',
      product: { packageKey: revision.packageKey, name: 'Bound probe' },
      standardPackage: { packageId, digest }
    });
    const rejectedForeign = await call(
      'POST',
      '/api/v1/plugin-market/imports',
      { release: release(foreign.packageId, foreign.digest), admit: true },
      'foreign'
    );
    expect(rejectedForeign.statusCode).toBe(400);
    const rejectedDigest = await call(
      'POST',
      '/api/v1/plugin-market/imports',
      { release: release(revision.packageId, `sha256:${'0'.repeat(64)}`), admit: true },
      'digest'
    );
    expect(rejectedDigest.statusCode).toBe(400);
    const admitted = await call(
      'POST',
      '/api/v1/plugin-market/imports',
      {
        release: release(revision.packageId, revision.digest),
        releaseId: 'bound-release',
        admit: true
      },
      'bound'
    );
    expect(admitted.statusCode).toBe(200);
    const conflicting = await call(
      'POST',
      '/api/v1/plugin-market/imports',
      {
        release: {
          ...release(revision.packageId, revision.digest),
          product: { packageKey: revision.packageKey, name: 'Changed name' }
        },
        releaseId: 'bound-release',
        admit: true
      },
      'bound-collision'
    );
    expect(conflicting.statusCode).toBe(409);
    expect(
      (
        await pool.query(
          'SELECT count(*)::int AS count FROM plugin_market_imports WHERE tenant_id=$1',
          [actor.tenantId]
        )
      ).rows[0]?.count
    ).toBe(1);
    const entryUrl = `/api/v1/plugin-market/catalog/entry?sourceNamespace=enterprise&packageKey=${revision.packageKey}`;
    const entry = (await call('GET', entryUrl)).json().document;
    expect(entry.release.catalogOnly).toBe(false);
    expect(entry.actions).toMatchObject([{ code: 'install', executable: true, blockers: [] }]);
    const previewInput = {
      sourceNamespace: 'enterprise',
      packageKey: revision.packageKey,
      releaseDigest: admitted.json().releaseDigest
    };
    const preview = await call('POST', '/api/v1/plugin-market/install-previews', previewInput);
    expect(preview.statusCode).toBe(200);
    expect(preview.json().blockers).toEqual([]);
    const request = {
      planRef: preview.json().planRef,
      planDigest: preview.json().planDigest,
      scope: { kind: 'tenant' }
    };
    const installed = await call(
      'POST',
      '/api/v1/plugin-market/installations',
      request,
      'install-bound'
    );
    expect(installed.statusCode).toBe(200);
    expect(installed.json()).toMatchObject({
      state: 'succeeded',
      evidence: { packageDigest: revision.digest }
    });
    const replay = await call(
      'POST',
      '/api/v1/plugin-market/installations',
      request,
      'install-bound'
    );
    expect(replay.statusCode).toBe(200);
    expect(replay.json().installationHandle).toBe(installed.json().installationHandle);
    const installedEntry = (await call('GET', entryUrl)).json().document;
    expect(installedEntry.context.installation).toBe('installed_disabled');
    expect(installedEntry.actions).toMatchObject([
      { code: 'install', executable: false, blockers: ['already_installed'] }
    ]);
    const installedList = (await call('GET', '/api/v1/plugin-market/catalog')).json().items;
    expect(
      installedList.find(
        (item: { product: { sourceNamespace: string } }) =>
          item.product.sourceNamespace === 'enterprise'
      )?.context.installation
    ).toBe('installed_disabled');
    const secondPreview = await call(
      'POST',
      '/api/v1/plugin-market/install-previews',
      previewInput
    );
    expect(secondPreview.json().blockers).toEqual(['already_installed']);
    expect(
      (await pool.query('SELECT count(*)::int AS count FROM plugin_installations')).rows[0]?.count
    ).toBe(1);
    expect(
      (
        await call(
          'POST',
          '/api/v1/plugin-market/installations',
          { ...request, planDigest: `sha256:${'0'.repeat(64)}` },
          'wrong-plan'
        )
      ).statusCode
    ).toBe(409);
    await pool.query(
      "UPDATE plugin_market_install_plans SET expires_at=now()-interval '1 second' WHERE tenant_id=$1 AND plan_ref=$2",
      [actor.tenantId, request.planRef]
    );
    expect(
      (await call('POST', '/api/v1/plugin-market/installations', request, 'expired')).statusCode
    ).toBe(409);
  });

  it('backfills an imported MCP revision into the market and installs its exact release', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const schema = `market_projection_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...fileConfig.database, schema }, () => {});
    cleanup.push(() => pool.end());
    cleanup.push(() => pool.query(`DROP SCHEMA "${schema}" CASCADE`));
    await migrate(pool, resolve('migrations'), schema);
    const standard = new StandardPluginService(new PgPluginPlatformStore(pool), {
      artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
      authority: { authorize: async () => true }
    });
    const actor = { tenantId: `project-${randomBytes(5).toString('hex')}`, userId: 'operator' };
    const revision = await standard.importPackage(
      { tenantId: actor.tenantId, subjectId: actor.userId, subjectKind: 'user' },
      supply(`probe-${actor.tenantId}`),
      'import-before-market'
    );
    const app = Fastify();
    cleanup.push(() => app.close());
    const options = {
      pool,
      standard,
      authorize: async () => true,
      resolveActor: () => actor
    };
    registerPluginMarketCatalog(app, options);
    registerPluginMarketLifecycle(app, options);
    registerStandardPluginRoutes(app, {
      service: standard,
      marketPool: pool,
      resolveActor: () => ({
        tenantId: actor.tenantId,
        subjectId: actor.userId,
        subjectKind: 'user'
      })
    });
    let skillPackageRead = true;
    let skillCatalogActor = actor;
    registerSkillRoutes(app, {
      service: null,
      standard,
      authorize: async (_actor, permission) => permission !== 'plugin.read' || skillPackageRead,
      resolveActor: () => skillCatalogActor
    });
    await app.ready();
    const importedSupply = supply(`api-${actor.tenantId}`);
    const imported = await app.inject({
      method: 'POST',
      url: '/api/v1/standard-plugins/imports',
      payload: {
        idempotencyKey: 'api-market-import',
        files: importedSupply.files.map((file) => ({
          path: file.path,
          contentBase64: Buffer.from(file.content).toString('base64')
        }))
      }
    });
    expect(imported.statusCode).toBe(200);
    expect(
      (
        await pool.query(
          'SELECT count(*)::int AS count FROM plugin_market_catalog_entries WHERE tenant_id=$1',
          [actor.tenantId]
        )
      ).rows[0]?.count
    ).toBe(1);
    const list = await app.inject({ method: 'GET', url: '/api/v1/plugin-market/catalog' });
    expect(list.statusCode).toBe(200);
    const document = list
      .json()
      .items.find(
        (item: { product: { packageKey: string } }) =>
          item.product.packageKey === revision.packageKey
      );
    expect(document).toMatchObject({
      product: { sourceNamespace: 'agent-plugins' },
      release: { catalogOnly: false },
      actions: [{ code: 'install', executable: true, blockers: [] }]
    });
    const preview = await app.inject({
      method: 'POST',
      url: '/api/v1/plugin-market/install-previews',
      payload: {
        sourceNamespace: 'agent-plugins',
        packageKey: revision.packageKey,
        releaseDigest: document.release.releaseDigest
      }
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().blockers).toEqual([]);
    const installation = await app.inject({
      method: 'POST',
      url: '/api/v1/plugin-market/installations',
      headers: { 'Idempotency-Key': 'projected-install' },
      payload: {
        planRef: preview.json().planRef,
        planDigest: preview.json().planDigest,
        scope: { kind: 'tenant' }
      }
    });
    expect(installation.statusCode).toBe(200);
    expect(installation.json().evidence.packageDigest).toBe(revision.digest);
    const replayList = await app.inject({ method: 'GET', url: '/api/v1/plugin-market/catalog' });
    expect(replayList.json().items).toHaveLength(2);
    expect(
      replayList
        .json()
        .items.find(
          (item: { product: { packageKey: string } }) =>
            item.product.packageKey === revision.packageKey
        )?.context.installation
    ).toBe('installed_disabled');
    expect(
      (await pool.query('SELECT count(*)::int AS count FROM plugin_market_releases')).rows[0]?.count
    ).toBe(2);
    const upgraded = await standard.importPackage(
      { tenantId: actor.tenantId, subjectId: actor.userId, subjectKind: 'user' },
      supply(revision.packageKey, '2.0.0'),
      'import-upgrade',
      revision.digest
    );
    const upgradedList = await app.inject({ method: 'GET', url: '/api/v1/plugin-market/catalog' });
    expect(
      upgradedList
        .json()
        .items.find(
          (item: { product: { packageKey: string } }) =>
            item.product.packageKey === revision.packageKey
        )?.release.releaseId
    ).toBe(`standard:${upgraded.packageId}`);
    await reconcileStandardMarketCatalog(pool, actor.tenantId, [revision]);
    const current = await app.inject({
      method: 'GET',
      url: `/api/v1/plugin-market/catalog/entry?sourceNamespace=agent-plugins&packageKey=${revision.packageKey}`
    });
    expect(current.json().document.release.releaseId).toBe(`standard:${upgraded.packageId}`);
    const curated = await app.inject({
      method: 'POST',
      url: '/api/v1/plugin-market/imports',
      headers: { 'Idempotency-Key': 'curated-standard' },
      payload: {
        sourceNamespace: 'agent-plugins',
        releaseId: 'curated-release',
        admit: true,
        release: {
          schemaVersion: 'tlaic.plugin.release/v1',
          product: { packageKey: revision.packageKey, name: 'Curated probe' },
          standardPackage: { packageId: upgraded.packageId, digest: upgraded.digest }
        }
      }
    });
    expect(curated.statusCode).toBe(200);
    const curatedList = await app.inject({ method: 'GET', url: '/api/v1/plugin-market/catalog' });
    expect(
      curatedList
        .json()
        .items.find(
          (item: { product: { packageKey: string } }) =>
            item.product.packageKey === revision.packageKey
        )?.release.releaseId
    ).toBe('curated-release');
    const skillPackage = parseAgentPluginPackage({
      market: 'agent-plugins',
      files: [
        {
          path: 'plugin.json',
          content: Buffer.from(JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'skill-probe' }))
        },
        {
          path: 'skills/probe/SKILL.md',
          content: Buffer.from('---\nname: probe\ndescription: Test skill\n---\nUse this skill.')
        }
      ]
    });
    if (!skillPackage.ok) throw new Error(skillPackage.error);
    const skillRevision = await standard.importPackage(
      { tenantId: actor.tenantId, subjectId: actor.userId, subjectKind: 'user' },
      toStandardPackageSupply(skillPackage.pkg),
      'import-skill-package'
    );
    const skillEntry = await app.inject({
      method: 'GET',
      url: `/api/v1/plugin-market/catalog/entry?sourceNamespace=agent-plugins&packageKey=${skillRevision.packageKey}`
    });
    expect(skillEntry.json().document).toMatchObject({
      release: { catalogOnly: true },
      actions: [{ code: 'install', executable: false }]
    });
    const skillCatalog = await app.inject({
      method: 'GET',
      url: '/api/v1/skill/standard-packages'
    });
    expect(skillCatalog.statusCode).toBe(200);
    expect(skillCatalog.json().data).toMatchObject([
      {
        packageId: skillRevision.packageId,
        packageKey: skillRevision.packageKey,
        componentId: 'skill:probe',
        name: 'probe',
        description: 'Test skill',
        availability: 'package-only'
      }
    ]);
    expect(JSON.stringify(skillCatalog.json())).not.toContain('Use this skill');
    skillPackageRead = false;
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/skill/standard-packages' })).json().data
    ).toEqual([]);
    skillPackageRead = true;
    skillCatalogActor = { tenantId: 'another-tenant', userId: actor.userId };
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/skill/standard-packages' })).json().data
    ).toEqual([]);
  });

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
