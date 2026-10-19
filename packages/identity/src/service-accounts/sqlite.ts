import type { DirectoryTx } from '../role-directory.js';
import type { SqliteOwnerDatabase } from '../account-store-sqlite.js';
import type { SqliteDirectoryTx } from '../authorization-sqlite.js';
import { applyIdentitySqliteMigrations } from '../sqlite-schema.js';
import type {
  ServiceAccountPrincipal,
  ServiceAccountReadQuery,
  ServiceAccountStore
} from './port.js';
import type {
  ServiceAccountGrant,
  ServiceAccountRecord,
  ServiceAccountWriteInput
} from './types.js';
import { ServiceAccountError, newServiceAccountId } from './types.js';

/**
 * SQLite service-account store — the local-runtime half of "resolve
 * account/device/workload" (EC-03): the same authority contract as
 * PgServiceAccountStore, expressed in the staged-batch model.
 *
 * Differences forced by the single-owner batch model, none of them a
 * contract change:
 *
 * - PG's `INSERT..SELECT..RETURNING` validates the owner AND returns the row
 *   in one statement. A staged batch commits only when the caller's
 *   `within()` work succeeds, so `create`/`update` pre-read the owner-join
 *   fact to keep the immediate `invalid_owner`/`not_found` errors, stage the
 *   write, and re-validate with an in-batch `expectRows` guard — the batch's
 *   own facts stay authoritative even against a writer on another
 *   coordination key. The returned record mirrors exactly what the batch
 *   commits (id/timestamps/revision computed here).
 * - PG's text[] columns and `scopes::jsonb` all become JSON text; the mapper
 *   parses symmetrically, so the port shape is unchanged.
 * - Reads (`list`/`get`/`authorize`/`readPrincipal`) hit the owner directly:
 *   a read passed a tx sees committed state, exactly like the PG reads that
 *   run outside the caller's transaction.
 */

const ACCOUNT_COLUMNS = `id, tenant_id, owner_user_id, name, description, status,
  scopes, endpoint_scope, model_scope, workspace_scope, ip_allowlist, revision,
  deleted, created_at, updated_at`;

interface AccountRow extends Record<string, string | number | null> {
  id: string;
  tenant_id: string;
  owner_user_id: string | null;
  name: string;
  description: string;
  status: string;
  scopes: string;
  endpoint_scope: string;
  model_scope: string;
  workspace_scope: string;
  ip_allowlist: string;
  revision: string | number;
  deleted: number;
  created_at: string;
  updated_at: string;
}

function parseArray(value: unknown): string[] {
  if (typeof value !== 'string' || value === '') return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function toRecord(row: AccountRow): ServiceAccountRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    ownerUserId: String(row.owner_user_id ?? ''),
    name: String(row.name),
    description: String(row.description ?? ''),
    status: row.status === 'disabled' ? 'disabled' : 'active',
    scopes: parseArray(row.scopes),
    endpointScope: parseArray(row.endpoint_scope),
    modelScope: parseArray(row.model_scope),
    workspaceScope: parseArray(row.workspace_scope),
    ipAllowlist: parseArray(row.ip_allowlist),
    revision: Number(row.revision ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function isSqliteDirectoryTx(tx: unknown): tx is SqliteDirectoryTx {
  return (
    typeof tx === 'object' &&
    tx !== null &&
    (tx as { directoryTx?: unknown }).directoryTx === 'identity-directory-tx' &&
    (tx as { backend?: unknown }).backend === 'sqlite'
  );
}

export class SqliteServiceAccountStore implements ServiceAccountStore {
  private constructor(
    private readonly db: SqliteOwnerDatabase,
    private readonly clock: () => Date
  ) {}

  static async open(
    db: SqliteOwnerDatabase,
    options: { now?: () => Date } = {}
  ): Promise<SqliteServiceAccountStore> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteServiceAccountStore(db, options.now ?? (() => new Date()));
  }

  private staged(tx: DirectoryTx): SqliteDirectoryTx {
    if (!isSqliteDirectoryTx(tx)) {
      throw new Error('transaction handle required by SqliteServiceAccountStore');
    }
    return tx;
  }

  private async row(
    sql: string,
    params: readonly (string | number | null)[]
  ): Promise<AccountRow | undefined> {
    return (await this.db.query(sql, params)).rows[0] as AccountRow | undefined;
  }

  /** Owner-join fact: an active user in the SAME tenant, or null. */
  private async ownerFact(tenantId: string, ownerUserId: string): Promise<{ id: string } | null> {
    const row = (
      await this.db.query(
        "SELECT id FROM identity_users WHERE tenant_id=? AND id=? AND status='active'",
        [tenantId, ownerUserId]
      )
    ).rows[0];
    return row ? { id: String(row['id']) } : null;
  }

  async create(input: ServiceAccountWriteInput, tx: DirectoryTx): Promise<ServiceAccountRecord> {
    const staged = this.staged(tx);
    const ownerUserId = input.ownerUserId ?? '';
    const owner = await this.ownerFact(input.tenantId, ownerUserId);
    if (!owner) {
      throw new ServiceAccountError(
        'invalid',
        'invalid_owner',
        'service account owner must be an active user in the same tenant'
      );
    }
    const id = newServiceAccountId();
    const now = this.clock().toISOString();
    const record: ServiceAccountRecord = {
      id,
      tenantId: input.tenantId,
      ownerUserId,
      name: input.name,
      description: input.description ?? '',
      status: input.status === 'disabled' ? 'disabled' : 'active',
      scopes: [...(input.scopes ?? [])],
      endpointScope: [...(input.endpointScope ?? [])],
      modelScope: [...(input.modelScope ?? [])],
      workspaceScope: [...(input.workspaceScope ?? [])],
      ipAllowlist: [...(input.ipAllowlist ?? [])],
      revision: 1,
      createdAt: now,
      updatedAt: now
    };
    staged.stage([
      {
        // The INSERT..SELECT join is the authority: even though the owner was
        // pre-read, an intervening writer cannot land an invalid owner.
        sql: `INSERT INTO identity_service_accounts
              (id, tenant_id, owner_user_id, name, description, status, scopes,
               endpoint_scope, model_scope, workspace_scope, ip_allowlist,
               revision, deleted, created_at, updated_at)
            SELECT ?,?,?,?,?,?,?,?,?,?,?,?,0,?,? FROM identity_users u
            WHERE u.tenant_id=? AND u.id=? AND u.status='active'`,
        params: [
          id,
          input.tenantId,
          ownerUserId,
          input.name,
          input.description ?? '',
          record.status,
          JSON.stringify(record.scopes),
          JSON.stringify(record.endpointScope),
          JSON.stringify(record.modelScope),
          JSON.stringify(record.workspaceScope),
          JSON.stringify(record.ipAllowlist),
          1,
          now,
          now,
          input.tenantId,
          ownerUserId
        ],
        expectRows: 1
      }
    ]);
    return record;
  }

  async update(
    id: string,
    input: ServiceAccountWriteInput,
    tx: DirectoryTx
  ): Promise<ServiceAccountRecord> {
    const staged = this.staged(tx);
    const ownerUserId = input.ownerUserId ?? '';
    const owner = await this.ownerFact(input.tenantId, ownerUserId);
    if (!owner) {
      throw new ServiceAccountError(
        'invalid',
        'invalid_owner',
        'service account owner must be an active user in the same tenant'
      );
    }
    const existing = await this.row(
      `SELECT ${ACCOUNT_COLUMNS} FROM identity_service_accounts WHERE tenant_id=? AND id=? AND deleted=0`,
      [input.tenantId, id]
    );
    if (!existing) {
      throw new ServiceAccountError(
        'not_found',
        'service_account_not_found',
        'service account not found'
      );
    }
    const now = this.clock().toISOString();
    const current = toRecord(existing);
    const next: ServiceAccountRecord = {
      ...current,
      ownerUserId,
      name: input.name,
      description: input.description ?? '',
      status: input.status === 'disabled' ? 'disabled' : 'active',
      scopes: [...(input.scopes ?? [])],
      endpointScope: [...(input.endpointScope ?? [])],
      modelScope: [...(input.modelScope ?? [])],
      workspaceScope: [...(input.workspaceScope ?? [])],
      ipAllowlist: [...(input.ipAllowlist ?? [])],
      revision: current.revision + 1,
      updatedAt: now
    };
    staged.stage([
      {
        // UPDATE..FROM equivalent: the WHERE EXISTS join re-validates the
        // owner inside the batch; expectRows is the PG rowCount check.
        sql: `UPDATE identity_service_accounts
              SET owner_user_id=(SELECT u.id FROM identity_users u WHERE u.tenant_id=identity_service_accounts.tenant_id AND u.id=? AND u.status='active'),
                  name=?, description=?, status=?,
                  scopes=?, endpoint_scope=?, model_scope=?, workspace_scope=?, ip_allowlist=?,
                  revision=revision+1, updated_at=?
              WHERE tenant_id=? AND id=? AND deleted=0
                AND EXISTS(SELECT 1 FROM identity_users u WHERE u.tenant_id=identity_service_accounts.tenant_id AND u.id=? AND u.status='active')`,
        params: [
          ownerUserId,
          input.name,
          input.description ?? '',
          next.status,
          JSON.stringify(next.scopes),
          JSON.stringify(next.endpointScope),
          JSON.stringify(next.modelScope),
          JSON.stringify(next.workspaceScope),
          JSON.stringify(next.ipAllowlist),
          now,
          input.tenantId,
          id,
          ownerUserId
        ],
        expectRows: 1
      }
    ]);
    return next;
  }

  async list(tenantId: string): Promise<ServiceAccountRecord[]> {
    const rows = (
      await this.db.query(
        `SELECT ${ACCOUNT_COLUMNS} FROM identity_service_accounts
         WHERE tenant_id=? AND deleted=0 ORDER BY created_at DESC, id DESC`,
        [tenantId]
      )
    ).rows;
    return rows.map((row) => toRecord(row as AccountRow));
  }

  async get(tenantId: string, id: string, tx?: DirectoryTx): Promise<ServiceAccountRecord | null> {
    if (tx) this.staged(tx);
    const row = await this.row(
      `SELECT ${ACCOUNT_COLUMNS} FROM identity_service_accounts WHERE tenant_id=? AND id=? AND deleted=0`,
      [tenantId, id]
    );
    return row ? toRecord(row) : null;
  }

  async authorize(
    tenantId: string,
    id: string,
    tx?: DirectoryTx
  ): Promise<ServiceAccountGrant | null> {
    if (tx) this.staged(tx);
    const row = await this.row(
      `SELECT owner_user_id, scopes, endpoint_scope, model_scope, workspace_scope, ip_allowlist
       FROM identity_service_accounts
       WHERE tenant_id=? AND id=? AND status='active' AND deleted=0`,
      [tenantId, id]
    );
    if (!row) return null;
    return {
      ownerUserId: String(row.owner_user_id ?? ''),
      scopes: parseArray(row.scopes),
      endpointScope: parseArray(row.endpoint_scope),
      modelScope: parseArray(row.model_scope),
      workspaceScope: parseArray(row.workspace_scope),
      ipAllowlist: parseArray(row.ip_allowlist)
    };
  }

  async readPrincipal(query: ServiceAccountReadQuery): Promise<ServiceAccountPrincipal | null> {
    // COMPOSITE lookup only: tenant AND subject, with the owner liveness
    // join — a colliding id in another tenant reads as unknown, never as
    // that tenant's account.
    const row = (
      await this.db.query(
        `SELECT sa.id, sa.tenant_id, sa.owner_user_id, sa.name, sa.description, sa.status,
                sa.scopes, sa.endpoint_scope, sa.model_scope, sa.workspace_scope, sa.ip_allowlist,
                sa.revision, sa.created_at, sa.updated_at,
                (SELECT u.status FROM identity_users u
                  WHERE u.id=sa.owner_user_id AND u.tenant_id=sa.tenant_id) AS owner_status
         FROM identity_service_accounts sa
         WHERE sa.tenant_id=? AND sa.id=? AND sa.deleted=0`,
        [query.tenantId, query.subjectId]
      )
    ).rows[0];
    if (!row) return null;
    const workspaceScope = parseArray(row['workspace_scope']);
    const ownerStatus =
      row['owner_status'] === null || row['owner_status'] === undefined
        ? 'missing'
        : String(row['owner_status']);
    return {
      kind: 'service',
      id: String(row['id']),
      tenantId: String(row['tenant_id']),
      status: row['status'] === 'disabled' ? 'disabled' : 'active',
      revision: Number(row['revision'] ?? 1),
      ownerUserId: String(row['owner_user_id'] ?? ''),
      owner: {
        userId: String(row['owner_user_id'] ?? ''),
        status:
          ownerStatus === 'active' || ownerStatus === 'suspended' || ownerStatus === 'archived'
            ? (ownerStatus as ServiceAccountPrincipal['owner']['status'])
            : 'missing'
      },
      scopes: parseArray(row['scopes']),
      endpointScope: parseArray(row['endpoint_scope']),
      modelScope: parseArray(row['model_scope']),
      workspaceScope,
      ipAllowlist: parseArray(row['ip_allowlist']),
      workspaceAllowed:
        query.workspaceId === undefined
          ? null
          : workspaceScope.length === 0 || workspaceScope.includes(query.workspaceId)
    };
  }
}

/**
 * Adapter-free authority view: the store IS a ServiceAccountAuthority
 * (`read`), so the local composition can pass one instance to both
 * ServiceAccountService.store and IdentityAuthorizationDeps.serviceAccounts.
 */
export function serviceAccountAuthorityOf(store: SqliteServiceAccountStore) {
  return {
    read: (query: ServiceAccountReadQuery) => store.readPrincipal(query)
  };
}
