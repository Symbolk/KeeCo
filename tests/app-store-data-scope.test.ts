import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase, type SqliteStatement } from '@keeco/storage';
import { SqliteStandardPluginStore, type StandardActor } from '@keeco/plugin-platform';
import type { StandardState } from '../packages/plugin-platform/src/standard-types.js';
import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import { DATA_PACKAGE_FILES, DATA_PACKAGE_NAME } from '../apps/api/src/first-party-data-package.js';
import { localDataScopeMigration } from '../apps/api/src/app-store-data-scope.js';
import type { DataApplicationBinding } from '../apps/api/src/local-data-application-binding.js';

describe('root data-scope migration / real Standard SQLite state', () => {
  let directory: string, db: SqliteDatabase, store: SqliteStandardPluginStore;
  let scope: Awaited<ReturnType<typeof localDataScopeMigration>>;
  const actor: StandardActor = {
    tenantId: newEntityId(),
    subjectId: newEntityId(),
    subjectKind: 'user'
  };
  const appId = newEntityId(),
    itemId = newEntityId(),
    versionId = newEntityId();
  const parsed = parseAgentPluginPackage({
    market: 'agent-plugins',
    files: DATA_PACKAGE_FILES.map((file) => ({ ...file, content: Buffer.from(file.content) }))
  });
  if (!parsed.ok) throw new Error('invalid bundled test data');
  const supply = toStandardPackageSupply(parsed.pkg);
  const binding = (scopeId = appId): DataApplicationBinding => ({
    applicationInstallationId: appId,
    itemId,
    versionId,
    artifactDigest: `sha256:${'a'.repeat(64)}`,
    dataScopeInstallationId: scopeId
  });
  function addLegacy(
    state: StandardState,
    subjectId = actor.subjectId,
    packageKey = DATA_PACKAGE_NAME
  ) {
    const packageId = newEntityId(),
      id = newEntityId(),
      at = new Date().toISOString();
    state.packages.push({
      id: packageId,
      tenantId: actor.tenantId,
      sourceNamespace: 'agent-plugins',
      packageKey,
      version: `content:${supply.digest}`,
      digest: supply.digest,
      kind: 'agent-plugins',
      trust: 'untrusted',
      manifest: {
        originalVersion: supply.originalVersion,
        originalManifest: supply.originalManifest,
        diagnostics: supply.diagnostics
      },
      dependencies: [],
      status: 'available',
      createdAt: at
    });
    state.revisions.push({
      packageId,
      tenantId: actor.tenantId,
      packageKey,
      digest: supply.digest,
      sequence: 1,
      originalVersion: supply.originalVersion,
      originalManifest: supply.originalManifest,
      directories: supply.directories,
      components: supply.components,
      assets: [],
      createdAt: at
    });
    state.installations.push({
      id,
      tenantId: actor.tenantId,
      packageId,
      scopeKind: 'user',
      scopeId: subjectId,
      desiredState: 'enabled',
      observedState: 'active',
      controlVersion: 1,
      effectiveVersion: 1,
      idempotencyKey: newEntityId(),
      activatedAt: at,
      revokedAt: null,
      revokeReason: null,
      lastError: null,
      createdAt: at,
      updatedAt: at
    });
    state.controls.push({
      installationId: id,
      tenantId: actor.tenantId,
      phase: 'idle',
      operationId: null,
      operation: null,
      targetPackageId: null,
      acquisitions: [],
      reason: null
    });
    return id;
  }
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-data-scope-'));
    db = await SqliteDatabase.open(join(directory, 'state.sqlite'));
    store = await SqliteStandardPluginStore.open(db);
    await db.query('CREATE TABLE consumer_results (value TEXT NOT NULL)');
    scope = await localDataScopeMigration(db);
  });
  afterEach(async () => {
    await db?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  const resolve = () => scope.scopeMigration(actor, { applicationInstallationId: appId });

  it('upgrades existing nonempty Standard state without rewriting it and preserves the original writer after reopen', async () => {
    const path = join(directory, 'upgrade.sqlite');
    let previous = await SqliteDatabase.open(path);
    try {
      const original = await SqliteStandardPluginStore.open(previous);
      const id = await original.transactStandard(actor.tenantId, (state) => addLegacy(state));
      await previous.query('UPDATE standard_plugin_state SET revision=71 WHERE tenant_id=?', [
        actor.tenantId
      ]);
      const before = await previous.query('SELECT revision,state FROM standard_plugin_state');
      let migrated = await localDataScopeMigration(previous);
      expect(await previous.query('SELECT revision,state FROM standard_plugin_state')).toEqual(
        before
      );
      expect(
        await migrated.scopeMigration(actor, { applicationInstallationId: appId })
      ).toMatchObject({ kind: 'legacy', dataScopeInstallationId: id });
      await migrated.withScopeCommit(actor, binding(id), () =>
        original.transactStandard(actor.tenantId, (state) => {
          addLegacy(state, newEntityId(), 'unrelated-package');
        })
      );
      expect(
        (await previous.query('SELECT revision FROM standard_plugin_state')).rows[0]!.revision
      ).toBe(72);
      await previous.close();
      previous = await SqliteDatabase.open(path);
      const reopened = await SqliteStandardPluginStore.open(previous);
      migrated = await localDataScopeMigration(previous);
      expect(
        await migrated.scopeMigration(actor, { applicationInstallationId: appId })
      ).toMatchObject({ kind: 'legacy', dataScopeInstallationId: id });
      await migrated.withScopeCommit(actor, binding(id), () =>
        reopened.transactStandard(actor.tenantId, () => undefined)
      );
      expect(
        (await previous.query('SELECT revision FROM standard_plugin_state')).rows[0]!.revision
      ).toBe(73);
    } finally {
      await previous.close();
    }
  });

  it.each([0, 1.5, 9007199254740992])(
    'rejects unsafe existing revision %s without resetting its state',
    async (revision) => {
      const previous = await SqliteDatabase.open(join(directory, 'invalid-upgrade.sqlite'));
      try {
        const original = await SqliteStandardPluginStore.open(previous);
        await original.transactStandard(actor.tenantId, (state) => addLegacy(state));
        await previous.query('UPDATE standard_plugin_state SET revision=? WHERE tenant_id=?', [
          revision,
          actor.tenantId
        ]);
        // Select as text so the transport's independent int64 guard does not
        // hide whether migration preserves an unsafe pre-existing value.
        const read = () =>
          previous.query(
            'SELECT CAST(revision AS TEXT) AS revision,state FROM standard_plugin_state'
          );
        const before = await read();
        await expect(localDataScopeMigration(previous)).rejects.toThrow();
        expect(await read()).toEqual(before);
      } finally {
        await previous.close();
      }
    }
  );

  it.each([
    'same-revision',
    'skipped-revision',
    'delete',
    'replace',
    'move-tenant',
    'null-tenant',
    'rowid-insert',
    'rowid-update'
  ] as const)(
    'prevents %s from invalidating the original Standard revision proof',
    async (change) => {
      await store.transactStandard(actor.tenantId, () => undefined);
      if (change === 'rowid-update') await store.transactStandard(newEntityId(), () => undefined);
      const before = await db.query('SELECT tenant_id,revision,state FROM standard_plugin_state');
      const statements = {
        'same-revision': 'UPDATE standard_plugin_state SET state=state WHERE tenant_id=?',
        'skipped-revision':
          'UPDATE standard_plugin_state SET revision=revision+2 WHERE tenant_id=?',
        delete: 'DELETE FROM standard_plugin_state WHERE tenant_id=?',
        replace:
          'INSERT OR REPLACE INTO standard_plugin_state SELECT tenant_id,revision,state FROM standard_plugin_state WHERE tenant_id=?',
        'move-tenant':
          "UPDATE standard_plugin_state SET tenant_id=tenant_id||'-moved',revision=revision+1 WHERE tenant_id=?",
        'null-tenant':
          'UPDATE standard_plugin_state SET tenant_id=NULL,revision=revision+1 WHERE tenant_id=?',
        'rowid-insert':
          "INSERT OR REPLACE INTO standard_plugin_state(rowid,tenant_id,revision,state) SELECT rowid,tenant_id||'-new',1,state FROM standard_plugin_state WHERE tenant_id=?",
        'rowid-update':
          'UPDATE OR REPLACE standard_plugin_state SET rowid=(SELECT max(rowid) FROM standard_plugin_state),revision=revision+1 WHERE tenant_id=?'
      };
      await expect(db.query(statements[change], [actor.tenantId])).rejects.toThrow();
      expect(await db.query('SELECT tenant_id,revision,state FROM standard_plugin_state')).toEqual(
        before
      );
    }
  );

  it('uses an indexed empty-array proof without replacing the original Standard state', async () => {
    await store.transactStandard(actor.tenantId, () => undefined);
    const before = await db.query('SELECT revision,state FROM standard_plugin_state');
    let selected: SqliteStatement | undefined;
    const original = db.withCommitGuard.bind(db);
    const observe = vi.spyOn(db, 'withCommitGuard').mockImplementation((guards, task) => {
      selected ??= guards.find((guard) => guard.sql.includes('standard_plugin_state'));
      return original(guards, task);
    });
    try {
      expect(await scope.withScopeCommit(actor, binding(), async () => 'fresh')).toBe('fresh');
    } finally {
      observe.mockRestore();
    }
    expect(selected).toBeDefined();
    const plan = await db.query(`EXPLAIN QUERY PLAN ${selected!.sql}`, selected!.params);
    expect(
      plan.rows.some((row) => String(row.detail).includes('app_store_empty_standard_installations'))
    ).toBe(true);
    expect(await db.query('SELECT revision,state FROM standard_plugin_state')).toEqual(before);
  });

  it('does not treat a non-array legacy installation collection as an empty array', async () => {
    const id = await store.transactStandard(actor.tenantId, (state) => addLegacy(state));
    await db.query(
      `UPDATE standard_plugin_state SET revision=revision+1,state=json_set(state,'$.installations',json_object('retained',json_extract(state,'$.installations[0]'))) WHERE tenant_id=?`,
      [actor.tenantId]
    );
    expect(await resolve()).toMatchObject({ kind: 'legacy', dataScopeInstallationId: id });
    await expect(scope.withScopeCommit(actor, binding(), async () => 'leak')).rejects.toThrow();
  });

  it('rolls back a fresh write when its trigger inserts a legacy scope before COMMIT', async () => {
    await store.transactStandard(actor.tenantId, () => undefined);
    const state = JSON.parse(
      String(
        (
          await db.query('SELECT state FROM standard_plugin_state WHERE tenant_id=?', [
            actor.tenantId
          ])
        ).rows[0]!.state
      )
    ) as StandardState;
    addLegacy(state);
    await db.query('CREATE TABLE replacement_state(state TEXT NOT NULL)');
    await db.query('INSERT INTO replacement_state VALUES(?)', [JSON.stringify(state)]);
    await db.query(
      `CREATE TRIGGER create_legacy_scope AFTER INSERT ON consumer_results BEGIN UPDATE standard_plugin_state SET revision=revision+1,state=(SELECT state FROM replacement_state); END`
    );
    await expect(
      scope.withScopeCommit(actor, binding(), () =>
        db.query("INSERT INTO consumer_results VALUES ('leak')")
      )
    ).rejects.toThrow();
    expect((await db.query('SELECT value FROM consumer_results')).rows).toEqual([]);
    expect(await resolve()).toMatchObject({ kind: 'fresh', dataScopeInstallationId: appId });
  });

  it('uses the application ID only when this owner has no legacy data scope', async () => {
    expect(await resolve()).toMatchObject({ kind: 'fresh', dataScopeInstallationId: appId });
    await store.transactStandard(actor.tenantId, (state) => {
      addLegacy(state, newEntityId());
      addLegacy(state, actor.subjectId, 'unrelated-package');
    });
    expect(await resolve()).toMatchObject({ kind: 'fresh', dataScopeInstallationId: appId });
    expect(await scope.withScopeCommit(actor, binding(), async () => 'fresh')).toBe('fresh');
  });

  it('preserves one active scope with the bundled immutable digest and does not write during lookup', async () => {
    const id = await store.transactStandard(actor.tenantId, (state) => addLegacy(state));
    const before = await db.query('SELECT revision,state FROM standard_plugin_state');
    const migration = await resolve();
    expect(migration).toMatchObject({
      kind: 'legacy',
      dataScopeInstallationId: id,
      evidence: { reference: `standard-data:${id}` }
    });
    expect(await resolve()).toEqual(migration);
    expect(await db.query('SELECT revision,state FROM standard_plugin_state')).toEqual(before);
    expect(await scope.withScopeCommit(actor, binding(id), async () => 'legacy')).toBe('legacy');
  });

  it.each([
    'revoked',
    'multiple',
    'digest',
    'disabled',
    'inactive',
    'transition',
    'missing-control'
  ] as const)('denies %s legacy facts without falling back to fresh', async (reason) => {
    await store.transactStandard(actor.tenantId, (state) => {
      addLegacy(state);
      if (reason === 'revoked') state.installations[0]!.revokedAt = new Date().toISOString();
      if (reason === 'multiple') addLegacy(state);
      if (reason === 'digest') state.revisions[0]!.digest = `sha256:${'f'.repeat(64)}`;
      if (reason === 'disabled') state.installations[0]!.desiredState = 'disabled';
      if (reason === 'inactive') state.installations[0]!.observedState = 'failed';
      if (reason === 'transition') state.controls[0]!.phase = 'releasing';
      if (reason === 'missing-control') state.controls = [];
    });
    await expect(resolve()).rejects.toMatchObject({ code: 'app_store_admission_denied' });
  });

  it('rejects service actors and a binding to another legacy scope', async () => {
    const id = await store.transactStandard(actor.tenantId, (state) => addLegacy(state));
    await expect(
      scope.scopeMigration(
        { ...actor, subjectKind: 'service' },
        { applicationInstallationId: appId }
      )
    ).rejects.toMatchObject({ code: 'app_store_forbidden' });
    await expect(
      scope.withScopeCommit(actor, binding(newEntityId()), async () => id)
    ).rejects.toMatchObject({ code: 'app_store_admission_denied' });
  });

  it('allows unrelated Standard state/revision writes while checking exact scope facts', async () => {
    const id = await store.transactStandard(actor.tenantId, (state) => addLegacy(state));
    const migration = await resolve();
    await scope.withScopeCommit(actor, binding(id), async () => {
      await store.transactStandard(actor.tenantId, (state) => {
        addLegacy(state, newEntityId(), 'unrelated-package');
      });
      await db.query("INSERT INTO consumer_results VALUES ('valid')");
    });
    expect(await resolve()).toEqual(migration);
    expect((await db.query('SELECT value FROM consumer_results')).rows).toEqual([
      { value: 'valid' }
    ]);
  });

  it.each([
    ['legacy', 'read', 'revoke'],
    ['legacy', 'write', 'revoke'],
    ['fresh', 'read', 'add'],
    ['fresh', 'write', 'add'],
    ['legacy', 'read', 'add'],
    ['legacy', 'write', 'add']
  ] as const)(
    'fences %s %s against concurrent %s at the worker boundary',
    async (kind, mode, change) => {
      const id =
        kind === 'legacy'
          ? await store.transactStandard(actor.tenantId, (state) => addLegacy(state))
          : appId;
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const work = scope.withScopeCommit(actor, binding(id), async () => {
        entered();
        await resume;
        if (mode === 'write') await db.query("INSERT INTO consumer_results VALUES ('leak')");
        return 'sensitive';
      });
      const rejected = expect(work).rejects.toThrow();
      await started;
      await store.transactStandard(actor.tenantId, (state) => {
        if (change === 'add') addLegacy(state);
        else state.installations[0]!.revokedAt = new Date().toISOString();
      });
      release();
      await rejected;
      expect((await db.query('SELECT value FROM consumer_results')).rows).toEqual([]);
    }
  );
});
