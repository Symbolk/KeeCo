import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { AppOwner, AppPreparedRevision, AppInstallation } from '@keeco/contracts';
import {
  ApplicationService,
  SqliteAppCatalog,
  SqliteAppInstallations,
  StoredAppInstallations,
  ApplicationPreparationCoordinator,
  serializeAppDefinitionYaml,
  parseAppPackage,
  type ApplicationComponentHandle,
  sqliteApplicationDatabase,
  type AppPreparation
} from '@keeco/app-store';

describe('application preparation ownership and leases', () => {
  let root: string,
    db: SqliteDatabase,
    catalog: SqliteAppCatalog,
    installations: StoredAppInstallations;
  let record: AppInstallation, now: number;
  const coordinators: ApplicationPreparationCoordinator[] = [];
  const services: ApplicationService[] = [];
  const owner: AppOwner = { kind: 'local-owner', id: newEntityId() };
  const target = { kind: 'local-device' as const, host: 'desktop' as const, hostId: newEntityId() };
  const runtimeId = newEntityId();
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'keeco-app-preparation-'));
    db = await SqliteDatabase.open(join(root, 'applications.sqlite'));
    catalog = await SqliteAppCatalog.open(db);
    await SqliteAppInstallations.open(db, catalog);
    now = Date.now();
    installations = new StoredAppInstallations(sqliteApplicationDatabase(db), catalog, () => now);
    const source = await readFile(
      new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url)
    );
    const service = new ApplicationService(catalog, [
      { files: [{ path: 'app.yaml', base64: source.toString('base64') }] }
    ]);
    const [detail] = await service.initialize(owner);
    record = await installations.request(owner, target, {
      requestKey: 'test-prepare',
      appId: detail!.app.id,
      versionId: detail!.version.id,
      configuration: {}
    });
    record = await installations.connections.bind(
      owner,
      record.id,
      {
        expectedRevision: record.controlRevision,
        key: 'knowledge-service',
        authority: { service: 'fixture-mcp', reference: 'test-connection' },
        configuration: {}
      },
      { state: 'connected', revision: '1' }
    );
    service.dispose();
  });
  afterEach(async () => {
    for (const service of services.splice(0)) await service.dispose();
    for (const coordinator of coordinators.splice(0)) await coordinator.dispose();
    await db.close();
    await rm(root, { recursive: true, force: true });
  });
  it('switches an installation version with revision checks and preserves rollback configuration and identity', async () => {
    const before = structuredClone(record);
    const old = await catalog.getVersion(owner, record.appId, record.requestedVersionId);
    const definition = structuredClone(old!.definition);
    definition.version = '2.0.0';
    const parsed = parseAppPackage([
      { path: 'app.yaml', bytes: new TextEncoder().encode(serializeAppDefinitionYaml(definition)) }
    ]);
    const next = await catalog.appendVersion(owner, record.appId, {
      appYaml: parsed.appYaml,
      definition: parsed.definition,
      artifactDigest: parsed.artifactDigest
    });
    const app = (await catalog.get(owner, record.appId))!;
    await catalog.publish(owner, app.id, next.id, app.publication.revision);
    const changed = await installations.changeVersion(
      owner,
      record.id,
      record.controlRevision,
      next.id,
      {}
    );
    expect(changed.id).toBe(before.id);
    expect(changed.requestedVersionId).toBe(next.id);
    expect(changed.effective).toBeNull();
    expect(changed.connectionIds).toEqual([]);
    expect(await installations.connections.list(owner, record.id)).toEqual([]);
    expect((await installations.history(owner, record.id))[0]).toEqual(before);
    await expect(
      installations.changeVersion(owner, record.id, before.controlRevision, old!.id, {})
    ).rejects.toThrow('app_conflict');
    await expect(
      installations.history({ kind: 'local-owner', id: newEntityId() }, record.id)
    ).rejects.toThrow('app_not_found');
    const restored = await installations.changeVersion(
      owner,
      record.id,
      changed.controlRevision,
      old!.id,
      before.configuration
    );
    expect(restored.id).toBe(before.id);
    expect(restored.requestedVersionId).toBe(before.requestedVersionId);
    expect(restored.configuration).toEqual(before.configuration);
    expect(restored.effective).toBeNull();
  });
  const revision = (preparation: AppPreparation): AppPreparedRevision => ({
    id: newEntityId(),
    installationId: preparation.installation.id,
    versionId: preparation.installation.requestedVersionId,
    controlRevision: preparation.installation.controlRevision,
    capabilities: [],
    bindings: [],
    createdAt: new Date().toISOString()
  });
  const begin = () =>
    installations.beginPreparation(owner, record.id, target, runtimeId, record.controlRevision);

  function coordinator(
    handle: ApplicationComponentHandle,
    prepare?: () => Promise<ApplicationComponentHandle>
  ) {
    const source = new ApplicationService(catalog, []);
    const runtime = new ApplicationPreparationCoordinator({
      target,
      catalog,
      installations,
      readPackage: (actor, appId, versionId) => source.readVersionPackage(actor, appId, versionId),
      admit: async () => {},
      driver: () => ({ prepare: prepare ?? (async () => handle) }),
      connections: (installation) =>
        installations.connections.list(installation.owner, installation.id)
    });
    coordinators.push(runtime);
    return runtime;
  }
  function component() {
    let released = 0;
    const handle: ApplicationComponentHandle = {
      exports: [
        {
          name: 'search',
          kind: 'action',
          title: '搜索',
          description: '搜索知识库',
          availability: { state: 'authorization-required', reason: '会话调用前需验证授权。' }
        },
        {
          name: 'not-allowed',
          kind: 'action',
          title: '隐藏操作',
          description: '不在允许列表中',
          availability: { state: 'available' }
        }
      ],
      verify: async () => {},
      dispose: async () => {
        released++;
      }
    };
    return { handle, released: () => released };
  }

  function recoveryService(prepare = async (_installation: AppInstallation) => component().handle) {
    const service = new ApplicationService(catalog, [], installations);
    service.attachConnectionAuthority('fixture-mcp', 'mcp', {
      inspect: async () => ({ state: 'connected', revision: '1' })
    });
    service.attachHost({
      target,
      admit: async () => {},
      driver: () => ({ prepare: ({ installation }) => prepare(installation) })
    });
    services.push(service);
    return service;
  }
  async function additionalInstallation(host = target) {
    const next = await installations.request(owner, host, {
      requestKey: newEntityId(),
      appId: record.appId,
      versionId: record.requestedVersionId,
      configuration: {}
    });
    return installations.connections.bind(
      owner,
      next.id,
      {
        expectedRevision: next.controlRevision,
        key: 'knowledge-service',
        authority: { service: 'fixture-mcp', reference: 'test-connection' },
        configuration: {}
      },
      { state: 'connected', revision: '1' }
    );
  }
  it('recovers the current host without stealing a live lease or reusing an old capability', async () => {
    const old = coordinator(component().handle);
    const installed = await old.prepare(owner, record.id);
    const previous = (await old.inspect(owner, record.id))!;
    const service = recoveryService();
    const first = service.recoverHost(owner, target);
    expect(service.recoverHost(owner, target)).toBe(first);
    expect(await first).toEqual([{ installationId: record.id, outcome: 'waiting' }]);
    expect(await service.capabilities(owner, record.id)).toEqual([]);
    expect((await installations.get(owner, record.id))?.controlRevision).toBe(
      installed.controlRevision
    );
    now += 60001;
    expect(await service.recoverHost(owner, target)).toEqual([
      { installationId: record.id, outcome: 'reconciled' }
    ]);
    const current = await service.capabilities(owner, record.id);
    expect(current).toHaveLength(1);
    expect(current[0]?.installationRevisionId).not.toBe(previous.id);
    expect(current[0]?.id).not.toBe(previous.capabilities[0]?.id);
    expect(
      await service.resolveCapability(owner, record.id, previous.id, previous.capabilities[0]!.id)
    ).toBeNull();
    expect(await service.recoverHost({ kind: 'local-owner', id: newEntityId() }, target)).toEqual(
      []
    );
    expect(() => service.recoverHost(owner, { ...target, hostId: newEntityId() })).toThrow(
      'app_unavailable'
    );
  });
  it('does not recover another host, override disable, or repeatedly retry a configuration failure', async () => {
    const foreign = await additionalInstallation({ ...target, hostId: newEntityId() });
    const disabled = await additionalInstallation();
    await installations.control(owner, disabled.id, {
      expectedRevision: disabled.controlRevision,
      action: 'disable'
    });
    const removing = await additionalInstallation();
    await installations.control(owner, removing.id, {
      expectedRevision: removing.controlRevision,
      action: 'uninstall'
    });
    let attempts = 0;
    let repaired = false;
    const service = recoveryService(async () => {
      attempts++;
      if (!repaired) throw new Error('offline component');
      return component().handle;
    });
    expect(
      (await service.recoverHost(owner, target)).find((row) => row.installationId === record.id)
        ?.outcome
    ).toBe('failed');
    expect(
      (await service.recoverHost(owner, target)).find((row) => row.installationId === record.id)
        ?.outcome
    ).toBe('skipped');
    expect(attempts).toBe(1);
    expect((await installations.get(owner, foreign.id))?.controlRevision).toBe(
      foreign.controlRevision
    );
    expect((await installations.get(owner, disabled.id))?.desiredState).toBe('disabled');
    expect((await installations.get(owner, removing.id))?.desiredState).toBe('uninstalled');
    repaired = true;
    expect((await service.reconcileInstallation(owner, record.id)).observedState).toBe('ready');
    expect(attempts).toBe(2);
  });
  it('recovers independent applications and renews leases while one component is still loading', async () => {
    const fast = await additionalInstallation();
    let finish!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const service = recoveryService(async (installation) => {
      if (installation.id === record.id) {
        entered();
        await gate;
      }
      return component().handle;
    });
    const recovery = service.recoverHost(owner, target);
    try {
      await started;
      await expect
        .poll(async () => (await installations.get(owner, fast.id))?.observedState)
        .toBe('ready');
      now += 40000;
      await service.heartbeat();
      now += 40000;
      expect(await service.capabilities(owner, fast.id)).toHaveLength(1);
    } finally {
      finish();
    }
    expect((await recovery).every((row) => row.outcome === 'reconciled')).toBe(true);
    expect(await service.capabilities(owner, record.id)).toHaveLength(1);
  });

  it('loads only declared exports into an owned immutable revision and releases on shutdown', async () => {
    const unit = component();
    const runtime = coordinator(unit.handle);
    const [first, second] = await Promise.all([
      runtime.prepare(owner, record.id),
      runtime.prepare(owner, record.id)
    ]);
    expect(first).toEqual(second);
    const prepared = await installations.effectiveRevision(owner, record.id, runtime.runtimeId);
    expect(prepared?.capabilities).toHaveLength(1);
    expect(prepared?.capabilities[0]?.availability.state).toBe('authorization-required');
    expect(prepared?.bindings[0]?.exportName).toBe('search');
    await expect(
      runtime.prepare({ kind: 'local-owner', id: newEntityId() }, record.id)
    ).rejects.toMatchObject({ code: 'app_not_found' });
    expect(unit.released()).toBe(0);
    await runtime.dispose();
    expect(unit.released()).toBe(1);
    expect(await installations.effectiveRevision(owner, record.id, runtime.runtimeId)).toBeNull();
  });

  it('prepares required tools without an unbound optional MCP and never ignores a bound missing export', async () => {
    const old = (await catalog.getVersion(owner, record.appId, record.requestedVersionId))!;
    const definition = structuredClone(old.definition);
    definition.version = '1.1.0';
    definition.components.push({
      key: 'optional-browser',
      driver: 'mcp',
      connection: 'optional-browser'
    });
    definition.requirements.connections.push({
      key: 'optional-browser',
      adapter: 'mcp',
      required: false,
      configurationSchema: { type: 'object', additionalProperties: false }
    });
    definition.capabilities.push({
      key: 'browser-tools',
      kind: 'discovery',
      component: 'optional-browser',
      exports: { mode: 'allowlist', names: ['capture'] }
    });
    const bytes = new TextEncoder().encode(serializeAppDefinitionYaml(definition));
    const parsed = parseAppPackage([{ path: 'app.yaml', bytes }]);
    const version = await catalog.appendVersion(owner, record.appId, {
      appYaml: parsed.appYaml,
      definition: parsed.definition,
      artifactDigest: parsed.artifactDigest
    });
    const app = (await catalog.get(owner, record.appId))!;
    await catalog.publish(owner, app.id, version.id, app.publication.revision);
    record = await installations.changeVersion(
      owner,
      record.id,
      record.controlRevision,
      version.id,
      {}
    );
    record = await installations.connections.bind(
      owner,
      record.id,
      {
        expectedRevision: record.controlRevision,
        key: 'knowledge-service',
        authority: { service: 'fixture-mcp', reference: 'required' },
        configuration: {}
      },
      { state: 'connected', revision: '1' }
    );
    let preparedCount = 0;
    const runtime = coordinator(component().handle, async () => {
      preparedCount++;
      return component().handle;
    });
    await runtime.prepare(owner, record.id);
    expect(preparedCount).toBe(1);
    expect(
      (await installations.effectiveRevision(owner, record.id, runtime.runtimeId))?.capabilities
    ).toHaveLength(1);
    await runtime.dispose();
    record = (await installations.get(owner, record.id))!;
    record = await installations.connections.bind(
      owner,
      record.id,
      {
        expectedRevision: record.controlRevision,
        key: 'optional-browser',
        authority: { service: 'fixture-mcp', reference: 'browser' },
        configuration: {}
      },
      { state: 'connected', revision: '1' }
    );
    // Optional does not mean that a connected component can omit its promised export.
    await expect(coordinator(component().handle).prepare(owner, record.id)).rejects.toThrow(
      '组件未提供声明的能力'
    );
  });

  it('does not publish a late component after disable and disposes the completed handle', async () => {
    const unit = component();
    let loaded!: () => void, finish!: () => void;
    const loading = new Promise<void>((resolve) => {
      loaded = resolve;
    });
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const runtime = coordinator(unit.handle, async () => {
      loaded();
      await finished;
      return unit.handle;
    });
    const work = runtime.prepare(owner, record.id);
    const rejection = expect(work).rejects.toMatchObject({ code: 'app_conflict' });
    await loading;
    const current = await installations.get(owner, record.id);
    await installations.control(owner, record.id, {
      expectedRevision: current!.controlRevision,
      action: 'disable'
    });
    finish();
    await rejection;
    expect(unit.released()).toBe(1);
    expect((await installations.get(owner, record.id))?.observedState).toBe('disabled');
  });

  it('removes readiness when a borrowed service fails its heartbeat check', async () => {
    const unit = component();
    const runtime = coordinator(unit.handle);
    await runtime.prepare(owner, record.id);
    unit.handle.verify = async () => {
      throw new Error('service disposed');
    };
    await runtime.heartbeat();
    expect(unit.released()).toBe(1);
    expect((await installations.get(owner, record.id))?.failure?.code).toBe('runtime-lost');
    expect(await installations.effectiveRevision(owner, record.id, runtime.runtimeId)).toBeNull();
  });

  it('refuses missing declared exports and cleans up partially loaded components', async () => {
    const unit = component();
    unit.handle.exports = [];
    const runtime = coordinator(unit.handle);
    await expect(runtime.prepare(owner, record.id)).rejects.toThrow('组件未提供声明的能力');
    expect(unit.released()).toBe(1);
    expect((await installations.get(owner, record.id))?.failure?.code).toBe(
      'component-unavailable'
    );
  });

  it('does not claim readiness for dependencies that have not been assembled', async () => {
    const version = await catalog.getVersion(owner, record.appId, record.requestedVersionId);
    version!.definition.version = '1.0.1';
    version!.definition.dependencies = [{ appId: newEntityId(), versionId: newEntityId() }];
    const source = new ApplicationService(catalog, []);
    const next = await source.appendVersion(owner, record.appId, {
      files: [
        {
          path: 'app.yaml',
          base64: Buffer.from(serializeAppDefinitionYaml(version!.definition)).toString('base64')
        }
      ]
    });
    const app = await catalog.get(owner, record.appId);
    await catalog.publish(owner, record.appId, next.id, app!.publication.revision);
    record = await installations.request(owner, target, {
      requestKey: 'requires-dependency',
      appId: record.appId,
      versionId: next.id,
      configuration: {}
    });
    const unit = component();
    await expect(coordinator(unit.handle).prepare(owner, record.id)).rejects.toThrow(
      '应用依赖尚未完成装配'
    );
    expect(unit.released()).toBe(0);
    expect((await installations.get(owner, record.id))?.effective).toBeNull();
    source.dispose();
  });

  it('admits only the assigned host and one current runtime incarnation', async () => {
    await expect(
      installations.beginPreparation(
        owner,
        record.id,
        { ...target, hostId: newEntityId() },
        runtimeId,
        record.controlRevision
      )
    ).rejects.toMatchObject({ code: 'app_forbidden' });
    const preparation = await begin();
    await expect(
      installations.beginPreparation(
        owner,
        record.id,
        target,
        newEntityId(),
        preparation.installation.controlRevision
      )
    ).rejects.toMatchObject({ code: 'app_conflict' });
    const prepared = revision(preparation);
    const ready = await installations.commitPreparation(owner, preparation.lease, prepared);
    expect(ready.observedState).toBe('ready');
    expect(await installations.effectiveRevision(owner, record.id, runtimeId)).toEqual(prepared);
    expect(await installations.effectiveRevision(owner, record.id, newEntityId())).toBeNull();
    expect(
      await installations.effectiveRevision(
        { kind: 'local-owner', id: newEntityId() },
        record.id,
        runtimeId
      )
    ).toBeNull();
    await expect(
      db.transaction([
        { sql: 'UPDATE application_prepared_revisions SET record_json=?', params: ['{}'] }
      ])
    ).rejects.toThrow();
  });
  it('expires stale capabilities and allows recovery only with a fresh revision', async () => {
    const first = await begin();
    await installations.commitPreparation(owner, first.lease, revision(first));
    now += 60001;
    expect(await installations.effectiveRevision(owner, record.id, runtimeId)).toBeNull();
    await expect(installations.renewPreparation(owner, first.lease)).rejects.toMatchObject({
      code: 'app_conflict'
    });
    const second = await installations.beginPreparation(
      owner,
      record.id,
      target,
      newEntityId(),
      first.installation.controlRevision
    );
    expect(second.installation.effective).toBeNull();
    expect(second.installation.controlRevision).toBeGreaterThan(first.installation.controlRevision);
    await expect(
      installations.commitPreparation(owner, first.lease, revision(first))
    ).rejects.toMatchObject({ code: 'app_conflict' });
    await installations.commitPreparation(owner, second.lease, revision(second));
  });
  it('invalidates the loading attempt when disabled and never lets a late load restore readiness', async () => {
    const loading = await begin();
    await installations.control(owner, record.id, {
      expectedRevision: loading.installation.controlRevision,
      action: 'disable'
    });
    await expect(
      installations.commitPreparation(owner, loading.lease, revision(loading))
    ).rejects.toMatchObject({ code: 'app_conflict' });
    expect((await installations.get(owner, record.id))?.effective).toBeNull();
    expect(await installations.effectiveRevision(owner, record.id, runtimeId)).toBeNull();
  });
  it('configuration and uninstall invalidate ready bindings immediately', async () => {
    const loaded = await begin();
    await installations.commitPreparation(owner, loaded.lease, revision(loaded));
    const configured = await installations.configure(
      owner,
      record.id,
      loaded.installation.controlRevision,
      {}
    );
    expect(configured.effective).toBeNull();
    expect(await installations.effectiveRevision(owner, record.id, runtimeId)).toBeNull();
    const next = await installations.beginPreparation(
      owner,
      record.id,
      target,
      runtimeId,
      configured.controlRevision
    );
    await installations.commitPreparation(owner, next.lease, revision(next));
    const removing = await installations.control(owner, record.id, {
      expectedRevision: next.installation.controlRevision,
      action: 'uninstall'
    });
    expect(await installations.effectiveRevision(owner, record.id, runtimeId)).toBeNull();
    await installations.completeRemoval(owner, record.id, removing.controlRevision);
    expect((await installations.get(owner, record.id))?.observedState).toBe('uninstalled');
  });
  it('requires current published versions for readiness and renewal', async () => {
    const loaded = await begin();
    const app = await catalog.get(owner, record.appId);
    await catalog.revoke(owner, record.appId, record.requestedVersionId, app!.publication.revision);
    await expect(
      installations.commitPreparation(owner, loaded.lease, revision(loaded))
    ).rejects.toMatchObject({ code: 'app_revoked' });
    await expect(installations.renewPreparation(owner, loaded.lease)).rejects.toMatchObject({
      code: 'app_revoked'
    });
  });
  it('persists actionable failures and lets the owner retry preparation', async () => {
    const attempt = await begin();
    const failed = await installations.failPreparation(owner, attempt.lease, {
      code: 'connection-required',
      message: '请先连接知识库。'
    });
    expect(failed.failure?.code).toBe('connection-required');
    expect(failed.effective).toBeNull();
    const again = await installations.beginPreparation(
      owner,
      record.id,
      target,
      runtimeId,
      failed.controlRevision
    );
    expect(again.installation.failure).toBeNull();
    expect(again.installation.observedState).toBe('pending');
  });
  it('preserves revisions on disk without treating a restarted runtime as the previous owner', async () => {
    const loaded = await begin();
    const prepared = revision(loaded);
    await installations.commitPreparation(owner, loaded.lease, prepared);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'applications.sqlite'));
    catalog = await SqliteAppCatalog.open(db);
    await SqliteAppInstallations.open(db, catalog);
    installations = new StoredAppInstallations(sqliteApplicationDatabase(db), catalog, () => now);
    expect(await installations.effectiveRevision(owner, record.id, newEntityId())).toBeNull();
    expect((await installations.get(owner, record.id))?.effective?.revisionId).toBe(prepared.id);
  });

  it.each(
    (['disable', 'revoke', 'expire'] as const).flatMap((change) =>
      (['ambient', 'batch'] as const).map((mode) => ({ change, mode }))
    )
  )(
    'guards the actual database write after $change during an asynchronous $mode call',
    async ({ change, mode }) => {
      await db.transaction([
        { sql: 'CREATE TABLE guarded_application_effects(id TEXT PRIMARY KEY)' }
      ]);
      const loaded = await begin();
      const prepared = revision(loaded);
      await installations.commitPreparation(owner, loaded.lease, prepared);
      let entered!: () => void, proceed!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const released = new Promise<void>((resolve) => {
        proceed = resolve;
      });
      const effect = {
        sql: 'INSERT INTO guarded_application_effects(id) VALUES(?)',
        params: [newEntityId()]
      };
      const work =
        mode === 'batch'
          ? (async () => {
              // Same portable transaction contract used by declaration storage:
              // no Node async context or ambient commit guard is available.
              const storage = await SqliteAppInstallations.open(db, catalog);
              const guards = await storage.useCommitGuards(
                owner,
                record.id,
                runtimeId,
                prepared.id,
                loaded.installation.controlRevision
              );
              entered();
              await released;
              await db.transaction([...guards, effect, ...guards]);
            })()
          : installations.withUseCommitGuard(
              owner,
              record.id,
              runtimeId,
              prepared.id,
              loaded.installation.controlRevision,
              async () => {
                entered();
                await released;
                await db.transaction([effect]);
              }
            );
      const rejection = expect(work).rejects.toThrow();
      await started;
      if (change === 'disable')
        await installations.control(owner, record.id, {
          expectedRevision: loaded.installation.controlRevision,
          action: 'disable'
        });
      else if (change === 'revoke') {
        const app = await catalog.get(owner, record.appId);
        await catalog.revoke(
          owner,
          record.appId,
          record.requestedVersionId,
          app!.publication.revision
        );
      } else
        await db.transaction([
          {
            sql: 'UPDATE application_preparation_leases SET expires_at=0 WHERE installation_id=?',
            params: [record.id]
          }
        ]);
      proceed();
      await rejection;
      expect((await db.query('SELECT id FROM guarded_application_effects', [])).rows).toEqual([]);
    }
  );
});
