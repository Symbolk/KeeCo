import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import {
  AppStoreError,
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations
} from '@keeco/app-store';
import type { AppStoreOwner } from '@keeco/contracts';
import type { StandardActor } from '@keeco/plugin-platform';
import {
  SqliteDataApplicationBinding,
  type DataScopeMigration
} from '../apps/api/src/app-store-data-binding.js';
import type { DataApplicationBinding } from '../apps/api/src/local-data-application-binding.js';
import { testHost, testScope, testReceipt } from './helpers/app-store-preparation.js';

// Real isolated stores and commit predicates; the host is a protocol fixture, not model/OS readiness.
describe('data application binding / isolated SQLite authority', () => {
  let directory: string, db: SqliteDatabase;
  let catalog: SqliteAppStoreCatalog, installations: SqliteAppStoreInstallations;
  let port: SqliteDataApplicationBinding;
  let itemId: string, versionId: string, installationId: string;
  let migration: DataScopeMigration | null | undefined;
  let available: boolean;
  let incarnation = 0;
  const supported = new Set<string>();
  const owner: AppStoreOwner = { kind: 'local-owner', id: newEntityId() };
  const actor: StandardActor = {
    tenantId: newEntityId(),
    subjectId: newEntityId(),
    subjectKind: 'user'
  };
  const identity = {
    ownerId: owner.id,
    deviceId: testHost.hostId,
    userId: actor.subjectId,
    tenantId: actor.tenantId
  };
  const digest = `sha256:${'a'.repeat(64)}`;
  const evidence = { reference: 'trusted-root:explicit-inventory', digest };
  const manifest = {
    schemaVersion: 1 as const,
    hosts: ['desktop' as const],
    capabilities: [],
    permissions: ['data.read']
  };
  const options = () => ({
    currentOwner: async () => identity,
    async withScopeCommit<T>(
      _actor: StandardActor,
      _binding: DataApplicationBinding,
      task: () => Promise<T>
    ) {
      return db.withCommitGuard(
        [{ sql: 'SELECT active FROM trusted_scope_state WHERE active=1', expectRows: 1 }],
        task
      );
    },
    scopeMigration: async () =>
      migration === undefined
        ? { kind: 'fresh' as const, dataScopeInstallationId: installationId, evidence }
        : migration,
    appStore: {
      catalog,
      installations,
      dataHost: {
        async admitted() {
          if (!available) return null;
          const scope = await testScope(installations, owner);
          const installation = await installations.get(owner, installationId);
          const revision = await installations.getAdmittedRevision(owner, installationId, scope);
          const plan = revision && (await installations.getPlan(owner, revision.planId));
          const expectedIncarnation = incarnation;
          return installation && plan
            ? {
                installation,
                plan,
                scope,
                assertLive: async () => {
                  if (!available || incarnation !== expectedIncarnation)
                    throw new AppStoreError('app_store_host_unavailable');
                }
              }
            : null;
        },
        async requireSupported(_owner: AppStoreOwner, input: { versionId: string }) {
          if (!supported.has(input.versionId))
            throw new AppStoreError('app_store_host_unavailable');
        }
      }
    }
  });
  async function install(id: string) {
    const plan = await installations.createPlan(
      owner,
      {
        itemId,
        versionId: id,
        host: 'desktop',
        versionPolicy: 'fixed',
        configuration: []
      },
      testHost
    );
    const result = await installations.commit(owner, plan.id, newEntityId());
    installationId = result.installation.id;
    const scope = await testScope(installations, owner);
    const claim = await installations.claimPreparation(30000, scope);
    expect(
      await installations.completePreparation(
        claim!.id,
        claim!.attempt,
        testReceipt(claim, { kind: 'content', reference: digest }),
        scope
      )
    ).toBe(true);
    supported.add(id);
  }
  async function upgrade() {
    const version = await catalog.appendVersion(owner, itemId, {
      label: '2',
      artifactDigest: `sha256:${'b'.repeat(64)}`,
      manifest
    });
    await catalog.publish(
      owner,
      itemId,
      version.id,
      (await catalog.getItem(owner, itemId))!.head.revision
    );
    await install(version.id);
    return version.id;
  }
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-data-binding-'));
    db = await SqliteDatabase.open(join(directory, 'test.sqlite'));
    catalog = await SqliteAppStoreCatalog.open(db);
    installations = await SqliteAppStoreInstallations.open(db);
    available = true;
    incarnation = 0;
    migration = undefined;
    supported.clear();
    const item = await catalog.createItem(owner, {
      kind: 'skill',
      name: 'protocol-data',
      summary: '',
      publisherName: 'fixture',
      visibility: 'owner'
    });
    itemId = item.id;
    const version = await catalog.appendVersion(owner, itemId, {
      label: '1',
      artifactDigest: digest,
      manifest
    });
    versionId = version.id;
    await catalog.publish(owner, itemId, versionId, 0);
    await install(versionId);
    await db.query('CREATE TABLE consumer_results (value TEXT NOT NULL)');
    await db.query('CREATE TABLE trusted_scope_state (active INTEGER NOT NULL)');
    await db.query('INSERT INTO trusted_scope_state VALUES (1)');
    port = await SqliteDataApplicationBinding.open(db, options());
  });
  afterEach(async () => {
    await db?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('reuses only the installed SQL admission fence while checking live host and owner on every nested use', async () => {
    const config = options();
    const admitted = vi.spyOn(config.appStore.dataHost, 'admitted');
    const live = vi.spyOn(config.appStore.dataHost, 'requireSupported');
    const currentOwner = vi.spyOn(config, 'currentOwner');
    const scoped = await SqliteDataApplicationBinding.open(db, config);
    const binding = (await scoped.resolve(actor))!;
    admitted.mockClear();
    live.mockClear();
    currentOwner.mockClear();
    await scoped.withCommit(actor, binding, async () => {
      await scoped.assert(actor, binding);
      await scoped.assert({ ...actor }, { ...binding });
      await db.query("INSERT INTO consumer_results VALUES ('allowed')");
    });
    expect(admitted).toHaveBeenCalledTimes(1);
    expect(live).toHaveBeenCalledTimes(5);
    expect(currentOwner).toHaveBeenCalledTimes(5);
    await scoped.assert(actor, binding);
    expect(admitted).toHaveBeenCalledTimes(2);
  });

  it('keeps one original authority interval for nested uses of the same actor and binding', async () => {
    const config = options();
    const scoped = await SqliteDataApplicationBinding.open(db, config);
    const binding = (await scoped.resolve(actor))!;
    const scope = vi.spyOn(config, 'withScopeCommit');
    const installed = vi.spyOn(installations, 'withUseCommitGuard');
    await scoped.withCommit(actor, binding, async () => {
      await scoped.withCommit({ ...actor }, { ...binding }, async () => {
        await db.query("INSERT INTO consumer_results VALUES ('inside')");
      });
      expect(scope).toHaveBeenCalledTimes(1);
      expect(installed).toHaveBeenCalledTimes(1);
    });
    expect((await db.query('SELECT value FROM consumer_results')).rows).toEqual([
      { value: 'inside' }
    ]);
    await scoped.withCommit(actor, binding, async () => {});
    expect(scope).toHaveBeenCalledTimes(2);
    expect(installed).toHaveBeenCalledTimes(2);
  });

  it('ends a nested SQL lifetime before its still-active outer binding interval', async () => {
    const binding = (await port.resolve(actor))!;
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let escaped!: Promise<void>;
    await port.withCommit(actor, binding, async () => {
      await port.withCommit(actor, binding, async () => {
        escaped = (async () => {
          await gate;
          await db.query("INSERT INTO consumer_results VALUES ('escaped')");
        })();
      });
      const refused = expect(escaped).rejects.toThrow();
      resume();
      await refused;
      await db.query("INSERT INTO consumer_results VALUES ('outer')");
    });
    expect((await db.query('SELECT value FROM consumer_results')).rows).toEqual([
      { value: 'outer' }
    ]);
  });

  it('reuses installed binding predicates but rechecks current migration and supported versions', async () => {
    const config = options();
    const scoped = await SqliteDataApplicationBinding.open(db, config);
    const binding = (await scoped.resolve(actor))!;
    const version = vi.spyOn(catalog, 'getVersion');
    const migrate = vi.spyOn(config, 'scopeMigration');
    const support = vi.spyOn(config.appStore.dataHost, 'requireSupported');
    await scoped.withCommit(actor, binding, async () => {
      version.mockClear();
      migrate.mockClear();
      support.mockClear();
      await scoped.assert(actor, binding);
      await scoped.assert({ ...actor }, { ...binding });
      expect(version).not.toHaveBeenCalled();
      expect(migrate).toHaveBeenCalledTimes(2);
      expect(support).toHaveBeenCalledTimes(2);
      await db.query("INSERT INTO consumer_results VALUES ('allowed')");
    });
    expect((await db.query('SELECT * FROM consumer_results')).rows).toHaveLength(1);
  });

  it.each(['migration', 'support'] as const)(
    'rejects nested current %s revocation despite installed binding predicates',
    async (change) => {
      const binding = (await port.resolve(actor))!;
      await expect(
        port.withCommit(actor, binding, async () => {
          if (change === 'migration') migration = null;
          else supported.delete(binding.versionId);
          await port.assert(actor, binding);
          await db.query("INSERT INTO consumer_results VALUES ('leak')");
        })
      ).rejects.toThrow();
      expect((await db.query('SELECT * FROM consumer_results')).rows).toEqual([]);
    }
  );

  it('keeps full admission for hosts without a bound lifetime check and for another port', async () => {
    const config = options();
    const original = config.appStore.dataHost.admitted;
    const admission = vi.fn(async () => {
      const result = await original();
      if (!result) return null;
      const { assertLive: _live, ...facts } = result;
      return facts;
    });
    const fallback = await SqliteDataApplicationBinding.open(db, {
      ...config,
      appStore: {
        ...config.appStore,
        dataHost: { ...config.appStore.dataHost, admitted: admission }
      }
    });
    const binding = (await fallback.resolve(actor))!;
    admission.mockClear();
    await fallback.withCommit(actor, binding, () => fallback.assert(actor, binding));
    expect(admission).toHaveBeenCalledTimes(4);
    const otherConfig = options();
    const otherAdmission = vi.spyOn(otherConfig.appStore.dataHost, 'admitted');
    const other = await SqliteDataApplicationBinding.open(db, otherConfig);
    await port.withCommit(actor, binding, () => other.assert(actor, binding));
    expect(otherAdmission).toHaveBeenCalledTimes(1);
  });

  it.each(['owner', 'device', 'host-stop', 'host-restart', 'host-replace'] as const)(
    'refuses nested use after %s changes without releasing the read result',
    async (change) => {
      const config = options();
      const ownerRead = vi.spyOn(config, 'currentOwner');
      const scoped = await SqliteDataApplicationBinding.open(db, config);
      const binding = (await scoped.resolve(actor))!;
      await expect(
        scoped.withCommit(actor, binding, async () => {
          if (change === 'owner')
            ownerRead.mockResolvedValue({ ...identity, ownerId: newEntityId() });
          if (change === 'device')
            ownerRead.mockResolvedValue({ ...identity, deviceId: newEntityId() });
          if (change === 'host-stop') available = false;
          if (change === 'host-restart') incarnation++;
          if (change === 'host-replace') config.appStore.dataHost = options().appStore.dataHost;
          await scoped.assert(actor, binding);
          await db.query("INSERT INTO consumer_results VALUES ('leak')");
          return 'sensitive';
        })
      ).rejects.toThrow();
      expect((await db.query('SELECT * FROM consumer_results')).rows).toEqual([]);
    }
  );

  it('does not reuse admission for changed actor or binding fields inside the protected use', async () => {
    const binding = (await port.resolve(actor))!;
    await port.withCommit(actor, binding, async () => {
      await expect(port.assert({ ...actor, subjectId: newEntityId() }, binding)).rejects.toThrow();
      for (const changed of [
        { applicationInstallationId: newEntityId() },
        { itemId: newEntityId() },
        { dataScopeInstallationId: newEntityId() },
        { versionId: newEntityId() },
        { artifactDigest: `sha256:${'d'.repeat(64)}` }
      ])
        await expect(port.assert(actor, { ...binding, ...changed })).rejects.toThrow();
      await port.assert(actor, binding);
    });
  });

  it('does not retain the admission snapshot in a detached child after its SQL scope closes', async () => {
    const binding = (await port.resolve(actor))!;
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let detached!: Promise<void>;
    await port.withCommit(actor, binding, async () => {
      detached = (async () => {
        await gate;
        await port.assert(actor, binding);
      })();
    });
    const rejected = expect(detached).rejects.toThrow();
    resume();
    await rejected;
    await expect(port.assert(actor, binding)).resolves.toBeUndefined();
  });

  it('expires a still-running nested binding use when its original parent ends', async () => {
    const binding = (await port.resolve(actor))!;
    let entered!: () => void, resume!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let child!: Promise<void>;
    await port.withCommit(actor, binding, async () => {
      child = port.withCommit(actor, binding, async () => {
        entered();
        await gate;
        await port.assert(actor, binding);
        await db.query("INSERT INTO consumer_results VALUES ('leak')");
      });
      await started;
    });
    const refused = expect(child).rejects.toMatchObject({ code: 'app_store_host_unavailable' });
    resume();
    await refused;
    expect((await db.query('SELECT * FROM consumer_results')).rows).toEqual([]);
    await port.assert(actor, binding);
  });

  it('rejects direct SQL from a nested use after its parent binding scope ends', async () => {
    const binding = (await port.resolve(actor))!;
    let entered!: () => void, resume!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let child!: Promise<void>;
    await port.withCommit(actor, binding, async () => {
      child = port.withCommit(actor, binding, async () => {
        entered();
        await gate;
        await db.query("INSERT INTO consumer_results VALUES ('leak')");
      });
      await started;
    });
    const refused = expect(child).rejects.toThrow();
    resume();
    await refused;
    expect((await db.query('SELECT * FROM consumer_results')).rows).toEqual([]);
  });

  it('persists exact app-ID fresh scope across reopen without creating a parallel installation', async () => {
    const binding = await port.resolve(actor);
    expect(binding).toEqual({
      applicationInstallationId: installationId,
      itemId,
      versionId,
      artifactDigest: digest,
      dataScopeInstallationId: installationId
    });
    const reopened = await SqliteDataApplicationBinding.open(db, options());
    expect(await reopened.resolve(actor)).toEqual(binding);
    expect(await installations.list(owner)).toHaveLength(1);
    expect((await db.query('SELECT * FROM app_store_data_scope_bindings')).rows).toHaveLength(1);
    expect(await reopened.withCommit(actor, binding!, async () => 'permitted')).toBe('permitted');
  });

  it('requires explicit trusted migration, rejects fresh random scopes, and never reassigns a map', async () => {
    migration = null;
    await expect(port.resolve(actor)).rejects.toMatchObject({ code: 'app_store_admission_denied' });
    migration = { kind: 'fresh', dataScopeInstallationId: newEntityId(), evidence };
    await expect(port.resolve(actor)).rejects.toMatchObject({ code: 'app_store_admission_denied' });
    migration = { kind: 'legacy', dataScopeInstallationId: newEntityId(), evidence };
    const binding = await port.resolve(actor);
    expect(binding?.dataScopeInstallationId).toBe(migration.dataScopeInstallationId);
    migration = undefined;
    await expect(port.resolve(actor)).rejects.toMatchObject({ code: 'app_store_forbidden' });
    expect(
      (await db.query('SELECT data_scope_installation_id FROM app_store_data_scope_bindings'))
        .rows[0]?.['data_scope_installation_id']
    ).toBe(binding!.dataScopeInstallationId);
    await expect(
      db.query('UPDATE app_store_data_scope_bindings SET subject_id=?', [newEntityId()])
    ).rejects.toThrow();
    await expect(db.query('DELETE FROM app_store_data_scope_bindings')).rejects.toThrow();
  });

  it('does not convert a revoked legacy scope into usable data through its migration receipt', async () => {
    migration = { kind: 'legacy', dataScopeInstallationId: newEntityId(), evidence };
    const binding = (await port.resolve(actor))!;
    migration = null; // The trusted inventory still sees the original scope and now rejects it.
    await expect(port.assert(actor, binding)).rejects.toMatchObject({
      code: 'app_store_admission_denied'
    });
    let used = false;
    await expect(
      port.withCommit(actor, binding, async () => {
        used = true;
      })
    ).rejects.toThrow();
    expect(used).toBe(false);
    expect((await db.query('SELECT * FROM app_store_data_scope_bindings')).rows).toHaveLength(1);
  });

  it('refuses migration evidence drift rather than replacing its immutable decision', async () => {
    migration = { kind: 'legacy', dataScopeInstallationId: newEntityId(), evidence };
    const binding = (await port.resolve(actor))!;
    migration = { ...migration, evidence: { ...evidence, reference: 'different:inventory' } };
    await expect(port.assert(actor, binding)).rejects.toMatchObject({
      code: 'app_store_forbidden'
    });
  });

  it.each(['read', 'write'] as const)(
    'fences %s on the trusted old-scope commit predicate',
    async (mode) => {
      migration = { kind: 'legacy', dataScopeInstallationId: newEntityId(), evidence };
      const binding = (await port.resolve(actor))!;
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const work = port.withCommit(actor, binding, async () => {
        entered();
        await resume;
        if (mode === 'write') await db.query("INSERT INTO consumer_results VALUES ('leak')");
        return 'sensitive';
      });
      const rejected = expect(work).rejects.toThrow();
      await started;
      await db.query('UPDATE trusted_scope_state SET active=0');
      release();
      await rejected;
      expect((await db.query('SELECT * FROM consumer_results')).rows).toEqual([]);
    }
  );

  it('checks owner, device, actor and sealed item/scope/digest on every use', async () => {
    const binding = (await port.resolve(actor))!;
    for (const wrong of [
      { ...actor, subjectId: newEntityId() },
      { ...actor, tenantId: newEntityId() },
      { ...actor, subjectKind: 'service' as const }
    ])
      await expect(port.assert(wrong, binding)).rejects.toMatchObject({
        code: 'app_store_forbidden'
      });
    for (const changed of [
      { itemId: newEntityId() },
      { applicationInstallationId: newEntityId() },
      { dataScopeInstallationId: newEntityId() },
      { artifactDigest: `sha256:${'c'.repeat(64)}` }
    ])
      await expect(port.assert(actor, { ...binding, ...changed })).rejects.toThrow();
    const wrongDevice = await SqliteDataApplicationBinding.open(db, {
      ...options(),
      currentOwner: async () => ({ ...identity, deviceId: newEntityId() })
    });
    await expect(wrongDevice.resolve(actor)).rejects.toMatchObject({ code: 'app_store_forbidden' });
    available = false;
    expect(await port.resolve(actor)).toBeNull();
    await expect(port.assert(actor, binding)).rejects.toMatchObject({
      code: 'app_store_host_unavailable'
    });
  });

  it('retains immutable old bindings after upgrade while resolving new work to current version', async () => {
    const old = (await port.resolve(actor))!;
    const snapshot = JSON.stringify(old);
    const nextVersion = await upgrade();
    expect((await port.resolve(actor))!.versionId).toBe(nextVersion);
    await port.assert(actor, old);
    expect(await port.withCommit(actor, old, async () => 'old-compatible')).toBe('old-compatible');
    expect(JSON.stringify(old)).toBe(snapshot);
    supported.delete(old.versionId);
    await expect(port.assert(actor, old)).rejects.toMatchObject({
      code: 'app_store_host_unavailable'
    });
  });

  it('keeps an admitted old binding when a new candidate fails preparation', async () => {
    const old = (await port.resolve(actor))!;
    const before = await installations.get(owner, installationId);
    const candidate = await catalog.appendVersion(owner, itemId, {
      label: 'failed-candidate',
      artifactDigest: `sha256:${'b'.repeat(64)}`,
      manifest
    });
    await catalog.publish(
      owner,
      itemId,
      candidate.id,
      (await catalog.getItem(owner, itemId))!.head.revision
    );
    const plan = await installations.createPlan(
      owner,
      {
        itemId,
        versionId: candidate.id,
        host: 'desktop',
        versionPolicy: 'fixed',
        configuration: []
      },
      testHost
    );
    await installations.commit(owner, plan.id, newEntityId());
    const scope = await testScope(installations, owner);
    const attempt = (await installations.claimPreparation(30000, scope))!;
    expect(
      await installations.failPreparation(attempt.id, attempt.attempt, 'host_not_ready', scope)
    ).toBe(true);
    expect(await installations.get(owner, installationId)).toMatchObject({
      effectiveRevisionId: before!.effectiveRevisionId,
      admissionOpen: true
    });
    expect(await port.resolve(actor)).toEqual(old);
    expect(await port.withCommit(actor, old, async () => 'previous-effective')).toBe(
      'previous-effective'
    );
    await catalog.revokeVersion(
      owner,
      itemId,
      candidate.id,
      (await catalog.getItem(owner, itemId))!.head.revision
    );
    await port.assert(actor, old);
  });

  it('does not reopen an old binding when a newer effective version is revoked', async () => {
    const old = (await port.resolve(actor))!;
    const effectiveVersion = await upgrade();
    await catalog.revokeVersion(
      owner,
      itemId,
      effectiveVersion,
      (await catalog.getItem(owner, itemId))!.head.revision
    );
    expect(await port.resolve(actor)).toBeNull();
    await expect(port.assert(actor, old)).rejects.toMatchObject({
      code: 'app_store_host_unavailable'
    });
  });

  it('rejects revoked historical versions even when the current installation remains usable', async () => {
    const old = (await port.resolve(actor))!;
    await upgrade();
    await catalog.revokeVersion(
      owner,
      itemId,
      old.versionId,
      (await catalog.getItem(owner, itemId))!.head.revision
    );
    await expect(port.assert(actor, old)).rejects.toMatchObject({
      code: 'app_store_version_revoked'
    });
    expect(await port.resolve(actor)).not.toBeNull();
  });

  it.each(['read', 'write'] as const)(
    'fences %s consumption against concurrent historical revocation',
    async (mode) => {
      const binding = (await port.resolve(actor))!;
      await upgrade();
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const work = port.withCommit(actor, binding, async () => {
        entered();
        await resume;
        if (mode === 'write') await db.query("INSERT INTO consumer_results VALUES ('leak')");
        return 'sensitive';
      });
      const rejected = expect(work).rejects.toThrow();
      await started;
      await catalog.revokeVersion(
        owner,
        itemId,
        binding.versionId,
        (await catalog.getItem(owner, itemId))!.head.revision
      );
      release();
      await rejected;
      expect((await db.query('SELECT * FROM consumer_results')).rows).toEqual([]);
    }
  );

  it('fences writes when the current app is disabled during use', async () => {
    const binding = (await port.resolve(actor))!;
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work = port.withCommit(actor, binding, async () => {
      entered();
      await resume;
      await db.query("INSERT INTO consumer_results VALUES ('leak')");
    });
    const rejected = expect(work).rejects.toThrow();
    await started;
    await installations.control(owner, installationId, {
      action: 'disable',
      expectedRevision: (await installations.get(owner, installationId))!.controlRevision,
      idempotencyKey: newEntityId()
    });
    release();
    await rejected;
    expect((await db.query('SELECT * FROM consumer_results')).rows).toEqual([]);
  });
});
