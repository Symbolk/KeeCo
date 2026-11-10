import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import { AppStoreError, type AppStoreCatalog, type AppStoreInstallations } from '@keeco/app-store';
import type {
  AppStoreInstallation,
  AppStoreOwner,
  AppStorePlan,
  AppStorePlanInput,
  AppStorePreparationScope,
  AppStorePreparationTarget
} from '@keeco/contracts';
import type { StandardActor } from '@keeco/plugin-platform';
import { SqliteDatabase, type SqliteStatement } from '@keeco/storage';
import type {
  DataApplicationBinding,
  DataApplicationPort
} from './local-data-application-binding.js';

const migrationSchema = z.strictObject({
  kind: z.enum(['fresh', 'legacy']),
  dataScopeInstallationId: z.uuidv7(),
  evidence: z.strictObject({
    reference: z.string().trim().min(1),
    digest: z.string().regex(/^sha256:[a-f0-9]{64}$/)
  })
});
export type DataScopeMigration = z.infer<typeof migrationSchema>;
type LocalOwner = { ownerId: string; deviceId: string; userId: string; tenantId: string };
type Admission = {
  installation: AppStoreInstallation;
  plan: AppStorePlan;
  scope: AppStorePreparationScope;
  /** Fresh original host lifetime check, bound to this admitted incarnation. */
  assertLive?: () => Promise<void>;
};
type GuardedDataUse = {
  active: boolean;
  key: string;
  owner: LocalOwner;
  admitted: Admission;
  host: SqliteDataApplicationBindingOptions['appStore']['dataHost'];
  migration: DataScopeMigration;
  guards: SqliteStatement[];
  parent: GuardedDataUse | undefined;
};
export interface SqliteDataApplicationBindingOptions {
  appStore: {
    catalog: Pick<AppStoreCatalog, 'getVersion'>;
    installations: Pick<AppStoreInstallations, 'withUseCommitGuard'>;
    readonly dataHost:
      | {
          admitted(): Promise<Admission | null>;
          requireSupported(
            owner: AppStoreOwner,
            input: Pick<AppStorePlanInput, 'itemId' | 'versionId' | 'host'>,
            target: AppStorePreparationTarget
          ): Promise<unknown>;
        }
      | undefined;
  };
  currentOwner(): Promise<LocalOwner | null>;
  /** Trusted root lookup must include revoked legacy scopes, verify exact ownership,
   * and return null for revoked/ambiguous scopes. Fresh requires proven absence of
   * legacy data. Evidence records that decision; it never proves permission.
   * Called again on use: a persisted migration does not restore revoked rights.
   */
  scopeMigration(
    actor: StandardActor,
    target: { ownerId: string; applicationInstallationId: string; itemId: string }
  ): Promise<DataScopeMigration | null>;
  /** Install root-owned SQLite predicates for the original scope (or proven
   * absence for fresh). These must use the same database as the data writes.
   * A lookup before/after task alone is not a commit fence.
   */
  withScopeCommit<T>(
    actor: StandardActor,
    binding: DataApplicationBinding,
    task: () => Promise<T>
  ): Promise<T>;
}

/** A data-scope reference attached to the existing App Store authority, never an installation. */
export class SqliteDataApplicationBinding implements DataApplicationPort {
  private readonly guardedUses = new AsyncLocalStorage<GuardedDataUse>();
  private guardedUse() {
    const scope = this.guardedUses.getStore();
    for (let current = scope; current; current = current.parent)
      if (!current.active || current.host !== this.options.appStore.dataHost)
        throw new AppStoreError('app_store_host_unavailable');
    return scope;
  }
  private useKey(actor: StandardActor, binding: DataApplicationBinding): string {
    return JSON.stringify([
      actor.tenantId,
      actor.subjectKind,
      actor.subjectId,
      binding.applicationInstallationId,
      binding.itemId,
      binding.versionId,
      binding.artifactDigest,
      binding.dataScopeInstallationId
    ]);
  }

  private constructor(
    private readonly db: SqliteDatabase,
    private readonly options: SqliteDataApplicationBindingOptions
  ) {}

  static async open(db: SqliteDatabase, options: SqliteDataApplicationBindingOptions) {
    await db.migrate('app-store-data-binding', 1, [
      {
        sql: `CREATE TABLE app_store_data_scope_bindings (
          application_installation_id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL, tenant_id TEXT NOT NULL, subject_id TEXT NOT NULL,
          item_id TEXT NOT NULL, data_scope_installation_id TEXT NOT NULL,
          migration_json TEXT NOT NULL, created_at TEXT NOT NULL,
          UNIQUE(owner_id, data_scope_installation_id)
        )`
      },
      {
        sql: `CREATE TRIGGER app_store_data_scope_bindings_no_update BEFORE UPDATE ON app_store_data_scope_bindings
          BEGIN SELECT RAISE(ABORT, 'data_scope_binding_immutable'); END`
      },
      {
        sql: `CREATE TRIGGER app_store_data_scope_bindings_no_delete BEFORE DELETE ON app_store_data_scope_bindings
          BEGIN SELECT RAISE(ABORT, 'data_scope_binding_immutable'); END`
      }
    ]);
    return new SqliteDataApplicationBinding(db, options);
  }

  private async admission(actor: StandardActor, binding?: DataApplicationBinding) {
    const owner = await this.options.currentOwner();
    if (
      !owner ||
      actor.subjectKind !== 'user' ||
      actor.subjectId !== owner.userId ||
      actor.tenantId !== owner.tenantId
    )
      throw new AppStoreError('app_store_forbidden');
    const guarded = this.guardedUse();
    if (binding && guarded?.key === this.useKey(actor, binding)) {
      if (!guarded.active || guarded.host !== this.options.appStore.dataHost)
        throw new AppStoreError('app_store_host_unavailable');
      if (
        owner.ownerId !== guarded.owner.ownerId ||
        owner.deviceId !== guarded.owner.deviceId ||
        owner.tenantId !== guarded.owner.tenantId ||
        owner.userId !== guarded.owner.userId
      )
        throw new AppStoreError('app_store_forbidden');
      // Every subsequent SQL query still runs the original installation/graph/scope
      // predicates. Only its already-bound metadata avoids repeated discovery.
      return { owner, admitted: guarded.admitted };
    }
    const admitted = await this.options.appStore.dataHost?.admitted();
    if (!admitted) return null;
    const { installation, scope, plan } = admitted;
    if (
      installation.owner.kind !== 'local-owner' ||
      installation.owner.id !== owner.ownerId ||
      scope.owner.kind !== 'local-owner' ||
      scope.owner.id !== owner.ownerId ||
      scope.target.kind !== 'local-device' ||
      scope.target.hostId !== owner.deviceId ||
      installation.itemId !== plan.itemId
    )
      throw new AppStoreError('app_store_forbidden');
    return { owner, admitted };
  }

  private async migration(actor: StandardActor, owner: LocalOwner, admitted: Admission) {
    const parsed = migrationSchema.safeParse(
      await this.options.scopeMigration(actor, {
        ownerId: owner.ownerId,
        applicationInstallationId: admitted.installation.id,
        itemId: admitted.installation.itemId
      })
    );
    if (
      !parsed.success ||
      (parsed.data.kind === 'fresh' &&
        parsed.data.dataScopeInstallationId !== admitted.installation.id)
    )
      throw new AppStoreError('app_store_admission_denied');
    return parsed.data;
  }

  private mappingGuard(
    actor: StandardActor,
    owner: LocalOwner,
    binding: DataApplicationBinding,
    migration: DataScopeMigration
  ): SqliteStatement {
    return {
      sql: `SELECT application_installation_id FROM app_store_data_scope_bindings
        WHERE application_installation_id=? AND owner_id=? AND tenant_id=? AND subject_id=?
        AND item_id=? AND data_scope_installation_id=? AND migration_json=?`,
      params: [
        binding.applicationInstallationId,
        owner.ownerId,
        actor.tenantId,
        actor.subjectId,
        binding.itemId,
        binding.dataScopeInstallationId,
        JSON.stringify(migration)
      ],
      expectRows: 1
    };
  }

  async resolve(actor: StandardActor): Promise<DataApplicationBinding | null> {
    const current = await this.admission(actor);
    if (!current) return null;
    const { owner, admitted } = current;
    const migration = await this.migration(actor, owner, admitted);
    const version = await this.options.appStore.catalog.getVersion(
      admitted.scope.owner,
      admitted.plan.itemId,
      admitted.plan.versionId
    );
    if (!version || version.revokedAt) throw new AppStoreError('app_store_version_revoked');
    const binding: DataApplicationBinding = {
      applicationInstallationId: admitted.installation.id,
      itemId: admitted.plan.itemId,
      versionId: version.id,
      artifactDigest: version.artifactDigest,
      dataScopeInstallationId: migration.dataScopeInstallationId
    };
    const guard = this.options.appStore.installations.withUseCommitGuard;
    if (!guard) throw new AppStoreError('app_store_unavailable');
    await this.db.withReadConsumerGuard(() =>
      this.db.coordinate(`app-store-data-binding:${binding.applicationInstallationId}`, () =>
        this.options.withScopeCommit(
          actor,
          binding,
          () =>
            guard.call(
              this.options.appStore.installations,
              admitted.installation,
              admitted.scope,
              async () => {
                await this.db.query(
                  `INSERT INTO app_store_data_scope_bindings
          (application_installation_id,owner_id,tenant_id,subject_id,item_id,data_scope_installation_id,migration_json,created_at)
          VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(application_installation_id) DO NOTHING`,
                  [
                    binding.applicationInstallationId,
                    owner.ownerId,
                    actor.tenantId,
                    actor.subjectId,
                    binding.itemId,
                    binding.dataScopeInstallationId,
                    JSON.stringify(migration),
                    new Date().toISOString()
                  ]
                );
                await this.assert(actor, binding);
              }
            ) as Promise<void>
        )
      )
    );
    return binding;
  }

  private async validated(actor: StandardActor, binding: DataApplicationBinding) {
    const current = await this.admission(actor, binding);
    if (!current) throw new AppStoreError('app_store_host_unavailable');
    const { owner, admitted } = current;
    if (
      binding.applicationInstallationId !== admitted.installation.id ||
      binding.itemId !== admitted.installation.itemId
    )
      throw new AppStoreError('app_store_forbidden');
    const migration = await this.migration(actor, owner, admitted);
    const guarded = this.guardedUse();
    if (guarded?.key === this.useKey(actor, binding)) {
      if (JSON.stringify(migration) !== JSON.stringify(guarded.migration))
        throw new AppStoreError('app_store_forbidden');
      await this.assertSupported(admitted, binding);
      this.guardedUse();
      // These exact mapping/version predicates are already installed around this
      // invocation. Execute them again rather than rediscovering their metadata.
      await this.db.query('SELECT 1');
      this.guardedUse();
      return { owner, admitted, migration, guards: guarded.guards };
    }
    const mapping = this.mappingGuard(actor, owner, binding, migration);
    const row = (await this.db.query(mapping.sql, mapping.params)).rows[0];
    if (!row || migration.dataScopeInstallationId !== binding.dataScopeInstallationId)
      throw new AppStoreError('app_store_forbidden');
    const version = await this.options.appStore.catalog.getVersion(
      admitted.scope.owner,
      binding.itemId,
      binding.versionId
    );
    if (!version || version.revokedAt) throw new AppStoreError('app_store_version_revoked');
    if (version.artifactDigest !== binding.artifactDigest)
      throw new AppStoreError('app_store_source_drift');
    await this.assertSupported(admitted, binding);
    return {
      owner,
      admitted,
      migration,
      guards: [
        mapping,
        {
          sql: 'SELECT id FROM store_versions WHERE id=? AND item_id=? AND artifact_digest=? AND revoked_at IS NULL',
          params: [binding.versionId, binding.itemId, binding.artifactDigest],
          expectRows: 1
        }
      ] satisfies SqliteStatement[]
    };
  }

  private async assertSupported(admitted: Admission, binding: DataApplicationBinding) {
    await this.options.appStore.dataHost!.requireSupported(
      admitted.scope.owner,
      { itemId: binding.itemId, versionId: binding.versionId, host: admitted.scope.target.host },
      admitted.scope.target
    );
    await admitted.assertLive?.();
  }

  async assert(actor: StandardActor, binding: DataApplicationBinding): Promise<void> {
    await this.validated(actor, binding);
  }

  async withCommit<T>(
    actor: StandardActor,
    binding: DataApplicationBinding,
    task: () => Promise<T>
  ): Promise<T> {
    const { owner, admitted, migration, guards } = await this.validated(actor, binding);
    const parent = this.guardedUse();
    const key = this.useKey(actor, binding);
    const consume = async () => {
      await this.assert(actor, binding);
      const result = await task();
      await this.assert(actor, binding);
      return result;
    };
    const withLifetime = async () => {
      if (!admitted.assertLive) return consume();
      const snapshot: GuardedDataUse = {
        active: true,
        key,
        owner: structuredClone(owner),
        admitted: {
          ...structuredClone({
            installation: admitted.installation,
            plan: admitted.plan,
            scope: admitted.scope
          }),
          assertLive: admitted.assertLive
        },
        host: this.options.appStore.dataHost,
        migration: structuredClone(migration),
        guards: structuredClone(guards),
        parent
      };
      try {
        return await this.db.withLifecycleCommitGuard(
          {
            get active() {
              return snapshot.active;
            },
            onDispose: () => () => {}
          },
          () => this.guardedUses.run(snapshot, consume)
        );
      } finally {
        snapshot.active = false;
      }
    };
    // The same authority predicates already surround every child SQL operation.
    // Keep its own disclosure check and lifetime so an inner return closes its
    // detached work even while the original outer interval is still active.
    if (parent?.key === key && admitted.assertLive)
      return this.db.withReadConsumerGuard(withLifetime);
    const guard = this.options.appStore.installations.withUseCommitGuard;
    if (!guard) throw new AppStoreError('app_store_unavailable');
    return this.db.withReadConsumerGuard(() =>
      this.options.withScopeCommit(actor, binding, () =>
        this.db.withCommitGuard(
          guards,
          () =>
            guard.call(
              this.options.appStore.installations,
              admitted.installation,
              admitted.scope,
              withLifetime
            ) as Promise<T>
        )
      )
    );
  }
}
