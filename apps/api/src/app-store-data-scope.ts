import { AppStoreError, descriptionDigest } from '@keeco/app-store';
import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import type { StandardActor } from '@keeco/plugin-platform';
import { DATA_PACKAGE_FILES, DATA_PACKAGE_NAME } from './first-party-data-package.js';
import type { DataApplicationBinding } from './local-data-application-binding.js';
import type { DataScopeMigration } from './app-store-data-binding.js';

const legacyQuery = `SELECT i.value AS installation, r.value AS revision, c.value AS control
  FROM standard_plugin_state s, json_each(s.state,'$.installations') i
  JOIN json_each(s.state,'$.revisions') r ON json_extract(r.value,'$.packageId')=json_extract(i.value,'$.packageId')
  LEFT JOIN json_each(s.state,'$.controls') c ON json_extract(c.value,'$.installationId')=json_extract(i.value,'$.id')
  WHERE s.tenant_id=? AND json_extract(i.value,'$.scopeKind')='user'
    AND json_extract(i.value,'$.scopeId')=? AND json_extract(r.value,'$.packageKey')=?`;

const emptyInstallations =
  "json_type(state,'$.installations')='array' AND json_array_length(state,'$.installations')=0";

/** Read the original Standard owner's facts without its transactStandard read/write
 * adapter. Neither browsing nor migration creates or enables a legacy install. */
export async function localDataScopeMigration(db: SqliteDatabase) {
  // This is an index over the original owner state, not a cached permission or
  // another migration ledger. SQLite updates it in the source write transaction.
  await db.migrate('app-store-data-scope-index', 1, [
    {
      sql: `CREATE INDEX app_store_empty_standard_installations ON standard_plugin_state(tenant_id) WHERE ${emptyInstallations}`
    }
  ]);
  // The existing Standard writer already uses INSERT 1 and UPDATE +1/CAS.
  // Enforce those facts before using its revision as a SQL equality proof.
  // Reject damaged history instead of resetting a revision or replacing a row.
  await db.migrate('app-store-standard-state-fence', 1, [
    {
      sql: `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM standard_plugin_state
        WHERE tenant_id IS NULL OR rowid<1 OR typeof(revision)<>'integer'
          OR revision<1 OR revision>9007199254740991)`,
      expectRows: 1
    },
    {
      sql: `CREATE TRIGGER app_store_standard_state_insert BEFORE INSERT ON standard_plugin_state
        WHEN NEW.tenant_id IS NULL OR typeof(NEW.revision)<>'integer' OR NEW.revision<>1
          OR EXISTS(SELECT 1 FROM standard_plugin_state WHERE tenant_id=NEW.tenant_id OR rowid=NEW.rowid)
        BEGIN SELECT RAISE(ABORT,'standard_state_revision_invalid'); END`
    },
    {
      sql: `CREATE TRIGGER app_store_standard_state_update BEFORE UPDATE ON standard_plugin_state
        WHEN NEW.tenant_id IS NOT OLD.tenant_id OR NEW.rowid IS NOT OLD.rowid
          OR typeof(NEW.revision)<>'integer' OR typeof(OLD.revision)<>'integer'
          OR OLD.revision<1 OR OLD.revision>=9007199254740991
          OR NEW.revision IS NOT (OLD.revision+1)
        BEGIN SELECT RAISE(ABORT,'standard_state_revision_invalid'); END`
    },
    {
      sql: `CREATE TRIGGER app_store_standard_state_delete BEFORE DELETE ON standard_plugin_state
        BEGIN SELECT RAISE(ABORT,'standard_state_history_retained'); END`
    }
  ]);
  const parsed = parseAgentPluginPackage({
    market: 'agent-plugins',
    files: DATA_PACKAGE_FILES.map((file) => ({ ...file, content: Buffer.from(file.content) }))
  });
  if (!parsed.ok) throw new Error('bundled_data_package_invalid');
  const expected = toStandardPackageSupply(parsed.pkg);
  const inspect = async (actor: StandardActor, installationId: string) => {
    if (actor.subjectKind !== 'user') throw new AppStoreError('app_store_forbidden');
    const params = [actor.tenantId, actor.subjectId, DATA_PACKAGE_NAME];
    // Both reads use one actual worker transaction. A prior revision alone
    // cannot prove the JSON facts read after an intervening state update.
    const [snapshot, selected] = await db.transaction([
      {
        sql: 'SELECT revision FROM standard_plugin_state WHERE tenant_id=?',
        params: [actor.tenantId]
      },
      { sql: legacyQuery, params }
    ]);
    const rows = selected!.rows;
    const revision = snapshot!.rows[0]?.revision;
    const sealed = (guard: SqliteStatement): SqliteStatement => ({
      ...guard,
      // This is a current SQL predicate, not an authorization cache. Unrelated
      // Standard writes advance the revision and fall back to the exact facts;
      // they do not become a new reason to refuse an otherwise valid scope.
      sql: `SELECT 1 WHERE CASE WHEN ${
        revision === undefined
          ? 'NOT EXISTS(SELECT 1 FROM standard_plugin_state WHERE tenant_id=?)'
          : 'EXISTS(SELECT 1 FROM standard_plugin_state WHERE tenant_id=? AND revision=?)'
      }
        THEN 1 ELSE (SELECT COUNT(*) FROM (${guard.sql}))=1 END`,
      params: [params[0]!, ...(revision === undefined ? [] : [revision]), ...(guard.params ?? [])]
    });
    if (!rows.length) {
      const migration: DataScopeMigration = {
        kind: 'fresh',
        dataScopeInstallationId: installationId,
        evidence: {
          reference: `native-data:${installationId}`,
          digest: descriptionDigest(
            JSON.stringify([
              actor.tenantId,
              actor.subjectId,
              installationId,
              'no-legacy-data-scope'
            ])
          )
        }
      };
      return {
        migration,
        guard: sealed({
          // CASE short-circuits the expensive legacy JSON join only when the
          // source's own index proves a strict empty array. All other shapes
          // and nonempty collections retain the exact original query.
          sql: `SELECT 1 WHERE CASE WHEN EXISTS (
            SELECT 1 FROM standard_plugin_state INDEXED BY app_store_empty_standard_installations
            WHERE tenant_id=? AND ${emptyInstallations}
          ) THEN 1 ELSE NOT EXISTS (${legacyQuery}) END`,
          params: [actor.tenantId, ...params],
          expectRows: 1,
          repeatableRead: true,
          beforeCommit: true
        } satisfies SqliteStatement)
      };
    }
    if (rows.length !== 1) throw new AppStoreError('app_store_admission_denied');
    const row = rows[0]!;
    const installation = JSON.parse(String(row['installation'])) as {
      id: string;
      tenantId: string;
      revokedAt: string | null;
      desiredState: string;
      observedState: string;
    };
    const packageRevision = JSON.parse(String(row['revision'])) as {
      tenantId: string;
      digest: string;
    };
    const control = row['control']
      ? (JSON.parse(String(row['control'])) as { phase: string; tenantId: string })
      : null;
    if (
      installation.tenantId !== actor.tenantId ||
      packageRevision.tenantId !== actor.tenantId ||
      packageRevision.digest !== expected.digest ||
      installation.revokedAt ||
      installation.desiredState !== 'enabled' ||
      installation.observedState !== 'active' ||
      !control ||
      control.tenantId !== actor.tenantId ||
      control.phase !== 'idle'
    )
      throw new AppStoreError('app_store_admission_denied');
    const migration: DataScopeMigration = {
      kind: 'legacy',
      dataScopeInstallationId: installation.id,
      evidence: {
        reference: `standard-data:${installation.id}`,
        digest: descriptionDigest(
          JSON.stringify([actor.tenantId, actor.subjectId, installation.id, packageRevision.digest])
        )
      }
    };
    return {
      migration,
      guard: sealed({
        // Keep uniqueness in the same worker transaction: an additional matching
        // installation must not leave the previously selected row usable.
        sql: `${legacyQuery} AND i.value=? AND r.value=? AND c.value=?
        AND (SELECT COUNT(*) FROM (${legacyQuery}))=1`,
        params: [
          ...params,
          String(row['installation']),
          String(row['revision']),
          String(row['control']),
          ...params
        ],
        expectRows: 1,
        repeatableRead: true,
        beforeCommit: true
      } satisfies SqliteStatement)
    };
  };
  return {
    async scopeMigration(actor: StandardActor, target: { applicationInstallationId: string }) {
      return (await inspect(actor, target.applicationInstallationId)).migration;
    },
    async withScopeCommit<T>(
      actor: StandardActor,
      binding: DataApplicationBinding,
      task: () => Promise<T>
    ) {
      const { migration, guard } = await inspect(actor, binding.applicationInstallationId);
      if (migration.dataScopeInstallationId !== binding.dataScopeInstallationId)
        throw new AppStoreError('app_store_admission_denied');
      return db.withReadConsumerGuard(() => db.withCommitGuard([guard], task));
    }
  };
}
