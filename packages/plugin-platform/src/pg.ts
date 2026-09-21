import { standardPgTransaction } from './standard-pg.js';
import type { StandardPluginStore, StandardState } from './standard-types.js';
import type { Pool } from 'pg';
import type { InstallationPatch, PluginPlatformStore } from './port.js';
import type { PluginInstallationRecord, PluginPackageRecord } from './types.js';

interface PackageRow {
  id: string;
  tenant_id: string;
  source_namespace: string;
  package_key: string;
  version: string;
  digest: string;
  kind: string;
  trust: PluginPackageRecord['trust'];
  manifest: Record<string, unknown>;
  dependencies: PluginPackageRecord['dependencies'];
  status: PluginPackageRecord['status'];
  created_at: Date;
}

interface InstallationRow {
  id: string;
  tenant_id: string;
  package_id: string;
  scope_kind: PluginInstallationRecord['scopeKind'];
  scope_id: string | null;
  desired_state: PluginInstallationRecord['desiredState'];
  observed_state: PluginInstallationRecord['observedState'];
  control_version: number;
  idempotency_key: string;
  activated_at: Date | null;
  revoked_at: Date | null;
  revoke_reason: string | null;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
}

function toPackage(row: PackageRow): PluginPackageRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    sourceNamespace: row.source_namespace,
    packageKey: row.package_key,
    version: row.version,
    digest: row.digest,
    kind: row.kind,
    trust: row.trust,
    manifest: row.manifest,
    dependencies: row.dependencies,
    status: row.status,
    createdAt: row.created_at.toISOString()
  };
}

function toInstallation(row: InstallationRow): PluginInstallationRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    packageId: row.package_id,
    scopeKind: row.scope_kind,
    scopeId: row.scope_id,
    desiredState: row.desired_state,
    observedState: row.observed_state,
    controlVersion: row.control_version,
    idempotencyKey: row.idempotency_key,
    activatedAt: row.activated_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
    revokeReason: row.revoke_reason,
    lastError: row.last_error,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

const PACKAGE_COLUMNS = `id, tenant_id, source_namespace, package_key, version, digest,
  kind, trust, manifest, dependencies, status, created_at`;
const INSTALLATION_COLUMNS = `id, tenant_id, package_id, scope_kind, scope_id, desired_state,
  observed_state, control_version, idempotency_key, activated_at, revoked_at, revoke_reason,
  last_error, created_at, updated_at`;

/**
 * PostgreSQL store (migration 0012). The CAS update writes only when the
 * stored control_version matches, inside one UPDATE — concurrent lifecycle
 * operations resolve at the database, never in process memory.
 */
export class PgPluginPlatformStore implements PluginPlatformStore, StandardPluginStore {
  readonly standardDurability = 'postgres' as const;
  transactStandard<T>(tenantId: string, mutate: (state: StandardState) => T): Promise<T> {
    return standardPgTransaction(this.pool, tenantId, mutate);
  }
  constructor(private readonly pool: Pool) {}

  async insertPackage(record: PluginPackageRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO plugin_packages (id, tenant_id, source_namespace, package_key, version,
         digest, kind, trust, manifest, dependencies, status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        record.id,
        record.tenantId,
        record.sourceNamespace,
        record.packageKey,
        record.version,
        record.digest,
        record.kind,
        record.trust,
        JSON.stringify(record.manifest),
        JSON.stringify(record.dependencies),
        record.status,
        record.createdAt
      ]
    );
  }

  async findPackage(tenantId: string, id: string): Promise<PluginPackageRecord | undefined> {
    const result = await this.pool.query<PackageRow>(
      `SELECT ${PACKAGE_COLUMNS} FROM plugin_packages WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id]
    );
    return result.rows[0] ? toPackage(result.rows[0]) : undefined;
  }

  async findPackageVersion(
    tenantId: string,
    sourceNamespace: string,
    packageKey: string,
    version: string
  ): Promise<PluginPackageRecord | undefined> {
    const result = await this.pool.query<PackageRow>(
      `SELECT ${PACKAGE_COLUMNS} FROM plugin_packages
       WHERE tenant_id = $1 AND source_namespace = $2 AND package_key = $3 AND version = $4`,
      [tenantId, sourceNamespace, packageKey, version]
    );
    return result.rows[0] ? toPackage(result.rows[0]) : undefined;
  }

  async listPackages(tenantId: string): Promise<PluginPackageRecord[]> {
    const result = await this.pool.query<PackageRow>(
      `SELECT ${PACKAGE_COLUMNS} FROM plugin_packages WHERE tenant_id = $1 ORDER BY id`,
      [tenantId]
    );
    return result.rows.map(toPackage);
  }

  async insertInstallation(record: PluginInstallationRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO plugin_installations (id, tenant_id, package_id, scope_kind, scope_id,
         desired_state, observed_state, control_version, idempotency_key, activated_at,
         revoked_at, revoke_reason, last_error, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        record.id,
        record.tenantId,
        record.packageId,
        record.scopeKind,
        record.scopeId,
        record.desiredState,
        record.observedState,
        record.controlVersion,
        record.idempotencyKey,
        record.activatedAt,
        record.revokedAt,
        record.revokeReason,
        record.lastError,
        record.createdAt,
        record.updatedAt
      ]
    );
  }

  async findInstallation(
    tenantId: string,
    id: string
  ): Promise<PluginInstallationRecord | undefined> {
    const result = await this.pool.query<InstallationRow>(
      `SELECT ${INSTALLATION_COLUMNS} FROM plugin_installations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id]
    );
    return result.rows[0] ? toInstallation(result.rows[0]) : undefined;
  }

  async findInstallationByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string
  ): Promise<PluginInstallationRecord | undefined> {
    const result = await this.pool.query<InstallationRow>(
      `SELECT ${INSTALLATION_COLUMNS} FROM plugin_installations
       WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, idempotencyKey]
    );
    return result.rows[0] ? toInstallation(result.rows[0]) : undefined;
  }

  async updateInstallation(
    tenantId: string,
    id: string,
    expectedControlVersion: number,
    patch: InstallationPatch
  ): Promise<boolean> {
    const sets: string[] = ['control_version = control_version + 1', 'updated_at = $1'];
    const params: (string | number | null)[] = [patch.updatedAt];
    const push = (column: string, value: string | null): void => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (patch.desiredState !== undefined) push('desired_state', patch.desiredState);
    if (patch.observedState !== undefined) push('observed_state', patch.observedState);
    if (patch.activatedAt !== undefined) push('activated_at', patch.activatedAt);
    if (patch.revokedAt !== undefined) push('revoked_at', patch.revokedAt);
    if (patch.revokeReason !== undefined) push('revoke_reason', patch.revokeReason);
    if (patch.lastError !== undefined) push('last_error', patch.lastError);
    params.push(tenantId, id, expectedControlVersion);
    const result = await this.pool.query(
      `UPDATE plugin_installations SET ${sets.join(', ')}
       WHERE tenant_id = $${params.length - 2} AND id = $${params.length - 1}
         AND control_version = $${params.length}`,
      params
    );
    return result.rowCount === 1;
  }

  async listInstallations(tenantId: string): Promise<PluginInstallationRecord[]> {
    const result = await this.pool.query<InstallationRow>(
      `SELECT ${INSTALLATION_COLUMNS} FROM plugin_installations
       WHERE tenant_id = $1 ORDER BY created_at, id`,
      [tenantId]
    );
    return result.rows.map(toInstallation);
  }
}
