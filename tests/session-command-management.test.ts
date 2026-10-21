import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage/local';
import { newEntityId } from '@keeco/ids';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { SqliteStandardPluginStore, StandardPluginService } from '@keeco/plugin-platform';
import { SessionCommandPlugins } from '../apps/api/src/session-command-plugins.js';
import { registerStandardPluginRoutes } from '../apps/api/src/standard-plugin-import.js';
import { registerPluginMarketCatalog } from '../apps/api/src/plugin-market-catalog.js';
import { SqliteStandardMarketStore } from '../apps/api/src/standard-market-store.js';

it('uses unified management, preserves disabled state across restart and fences execution and actors', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-command-management-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
  const actor = { tenantId: newEntityId(), subjectId: newEntityId(), subjectKind: 'user' as const };
  let allowed = true;
  let commands = new SessionCommandPlugins();
  const store = await SqliteStandardPluginStore.open(db);
  const createService = () => {
    const service = new StandardPluginService(store, {
      artifacts,
      authority: {
        authorize: async (candidate) =>
          allowed &&
          candidate.subjectId === actor.subjectId &&
          candidate.tenantId === actor.tenantId
      },
      owners: { 'session-command': commands }
    });
    commands.setService(service);
    return service;
  };
  let service = createService();
  const app = Fastify();
  registerStandardPluginRoutes(app, { service, resolveActor: () => (allowed ? actor : null) });
  registerPluginMarketCatalog(app, {
    standard: service,
    management: await SqliteStandardMarketStore.open(db, service),
    authorize: async () => true,
    resolveActor: () => ({ tenantId: actor.tenantId, userId: actor.subjectId }),
    cordis: async () => {
      await commands.list(actor);
      return [];
    }
  });
  const compact = vi.fn(async () => ({ status: 'compacted' }));
  const input = {
    tenantId: actor.tenantId,
    userId: actor.subjectId,
    sessionId: newEntityId(),
    modelId: 'selected',
    signal: new AbortController().signal
  };
  try {
    const initial = await commands.list(actor);
    expect(initial).toHaveLength(6);
    const rows = (await app.inject('/api/v1/standard-plugins/installations')).json();
    expect(rows).toHaveLength(6);
    const catalog = (await app.inject('/api/v1/plugin-market/catalog?pageSize=100')).json();
    expect(
      catalog.items.filter(
        (d: { product: { publisher: string } }) => d.product.publisher === 'KeeCo'
      )
    ).toHaveLength(6);
    const row = rows.find(
      (r: { revision: { packageKey: string } }) => r.revision.packageKey === 'keeco-command-compact'
    );
    await expect(commands.execute('compact', input, { compact })).resolves.toEqual({
      status: 'compacted'
    });
    const url = `/api/v1/standard-plugins/installations/${row.installation.id}`;
    const disable = await app.inject({
      method: 'POST',
      url: `${url}/disable`,
      payload: { expectedControlVersion: row.installation.controlVersion }
    });
    expect(disable.statusCode, disable.body).toBe(200);
    expect((await commands.list(actor)).map((c) => c.id)).not.toContain('compact');
    await expect(commands.execute('compact', input, { compact })).rejects.toThrow(
      'session_command_unavailable'
    );
    expect(compact).toHaveBeenCalledTimes(1);
    const stale = await app.inject({
      method: 'POST',
      url: `${url}/enable`,
      payload: { expectedControlVersion: row.installation.controlVersion }
    });
    expect(stale.statusCode).toBe(409);
    await commands.close();
    // PostgreSQL JSONB may reorder keys; ownership compares values, not serialized key order.
    await store.transactStandard(actor.tenantId, (state) => {
      for (const revision of state.revisions) revision.components = revision.components.map((component) => ({
        descriptor: component.descriptor, assetPaths: component.assetPaths, name: component.name, kind: component.kind, id: component.id
      }));
    });
    commands = new SessionCommandPlugins();
    service = createService();
    expect((await commands.list(actor)).map((c) => c.id)).not.toContain('compact');
    const disabled = await service.inspect(actor, row.installation.id);
    await service.enable(actor, row.installation.id, disabled.installation.controlVersion);
    expect((await commands.list(actor)).map((c) => c.id)).toContain('compact');
    expect(await service.listInstallations(actor)).toHaveLength(6);
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const running = commands.execute('compact', input, { compact: async (invocation) => {
      markStarted();
      return new Promise((resolve) => invocation.signal.addEventListener('abort', () => resolve({ status: 'canceled' }), { once: true }));
    } });
    await started;
    const active = await service.inspect(actor, row.installation.id);
    await service.disable(actor, row.installation.id, active.installation.controlVersion);
    await expect(running).resolves.toEqual({ status: 'canceled' });
    allowed = false;
    await expect(commands.execute('compact', input, { compact })).rejects.toThrow();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${url}/disable`,
          payload: { expectedControlVersion: 4 }
        })
      ).statusCode
    ).toBe(401);
    await expect(commands.list({ ...actor, subjectId: newEntityId() })).rejects.toThrow();
  } finally {
    await app.close();
    await commands.close();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
