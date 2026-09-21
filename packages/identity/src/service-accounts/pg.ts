import type { Pool, QueryResult, QueryResultRow } from 'pg';
import type { PgDirectoryTx } from '../authorization-pg.js';
import type { DirectoryTx } from '../role-directory.js';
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
 * PostgreSQL service-account store (P01c candidate table
 * `identity_service_accounts`), statement-for-statement from the legacy
 * gateway governance repository:
 *
 * - create is the legacy `createAccountSQL` INSERT..SELECT FROM identity_users
 *   (owner must exist, be active and live in the SAME tenant — the join is
 *   the authority, not a pre-read) RETURNING the stored row;
 * - update is `updateAccountSQL` UPDATE..FROM identity_users with the same
 *   owner revalidation;
 * - authorize is `authorizeAccountSQL`: active accounts only, so a disabled
 *   account has no grant the moment it is disabled;
 * - writes REQUIRE this backend's own transaction handle and reject
 *   null/undefined/foreign handles before any SQL runs (P01b discipline).
 */

interface AccountRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  owner_user_id: string | null;
  name: string;
  description: string;
  status: 'active' | 'disabled';
  scopes: unknown;
  endpoint_scope: string[];
  model_scope: string[];
  workspace_scope: string[];
  ip_allowlist: string[];
  revision: string | number;
  created_at: Date;
  updated_at: Date;
}

const ACCOUNT_COLUMNS = `id, tenant_id, owner_user_id, name, description, status,
  scopes, endpoint_scope, model_scope, workspace_scope, ip_allowlist, revision,
  created_at, updated_at`;

const LIST_SQL = `
  SELECT ${ACCOUNT_COLUMNS} FROM identity_service_accounts
  WHERE tenant_id = $1 AND NOT deleted
  ORDER BY created_at DESC, id DESC`;

const GET_SQL = `
  SELECT ${ACCOUNT_COLUMNS} FROM identity_service_accounts
  WHERE tenant_id = $1 AND id = $2 AND NOT deleted`;

const AUTHORIZE_SQL = `
  SELECT owner_user_id, scopes, endpoint_scope, model_scope, workspace_scope, ip_allowlist
  FROM identity_service_accounts
  WHERE tenant_id = $1 AND id = $2 AND status = 'active' AND NOT deleted`;

// Plan §4 authority read: the COMPOSITE lookup (tenant AND subject — a bare
// global subjectId query cannot be expressed) with the owner liveness join
// and the workspace boundary verdict computed in SQL, so the fact sheet one
// query returns is exactly what machine revalidation consumes.
const READ_PRINCIPAL_SQL = `
  SELECT sa.id, sa.tenant_id, sa.owner_user_id, sa.name, sa.description, sa.status,
    sa.scopes, sa.endpoint_scope, sa.model_scope, sa.workspace_scope, sa.ip_allowlist,
    sa.revision, sa.created_at, sa.updated_at,
    u.status AS owner_status
  FROM identity_service_accounts sa
  LEFT JOIN identity_users u
    ON u.id = sa.owner_user_id AND u.tenant_id = sa.tenant_id
  WHERE sa.tenant_id = $1 AND sa.id = $2 AND NOT sa.deleted`;

// The legacy owner-validated insert: the SELECT joins identity_users, so an
// unknown, suspended or cross-tenant owner selects zero rows and the insert
// returns nothing — the caller turns that into an error, never a
// half-validated account.
const CREATE_SQL = `
  INSERT INTO identity_service_accounts
    (id, tenant_id, owner_user_id, name, description, status, scopes,
     endpoint_scope, model_scope, workspace_scope, ip_allowlist)
  SELECT $1, $2, u.id, $4, $5, $6, $7::jsonb, $8, $9, $10, $11
  FROM identity_users u
  WHERE u.tenant_id = $2 AND u.id = $3 AND u.status = 'active'
  RETURNING ${ACCOUNT_COLUMNS}`;

const UPDATE_SQL = `
  UPDATE identity_service_accounts sa
  SET owner_user_id = u.id, name = $4, description = $5, status = $6,
      scopes = $7::jsonb, endpoint_scope = $8, model_scope = $9,
      workspace_scope = $10, ip_allowlist = $11, updated_at = now(),
      revision = sa.revision + 1
  FROM identity_users u
  WHERE sa.tenant_id = $1 AND sa.id = $2 AND NOT sa.deleted
    AND u.tenant_id = sa.tenant_id AND u.id = $3 AND u.status = 'active'
  RETURNING sa.id, sa.tenant_id, sa.owner_user_id, sa.name, sa.description,
    sa.status, sa.scopes, sa.endpoint_scope, sa.model_scope, sa.workspace_scope,
    sa.ip_allowlist, sa.revision, sa.created_at, sa.updated_at`;

/** Recognize this backend's own transaction handle before any SQL runs. */
function isPgDirectoryTx(tx: unknown): tx is PgDirectoryTx {
  return typeof tx === 'object' && tx !== null && 'client' in tx;
}

interface Executor {
  query<R extends QueryResultRow>(sql: string, values: readonly unknown[]): Promise<QueryResult<R>>;
}

function toRecord(row: AccountRow): ServiceAccountRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    ownerUserId: row.owner_user_id ?? '',
    name: row.name,
    description: row.description,
    status: row.status,
    scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [],
    endpointScope: row.endpoint_scope ?? [],
    modelScope: row.model_scope ?? [],
    workspaceScope: row.workspace_scope ?? [],
    ipAllowlist: row.ip_allowlist ?? [],
    revision: Number(row.revision ?? 1),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

function fieldParams(input: ServiceAccountWriteInput): unknown[] {
  return [
    input.name,
    input.description ?? '',
    input.status === 'disabled' ? 'disabled' : 'active',
    JSON.stringify([...(input.scopes ?? [])]),
    [...(input.endpointScope ?? [])],
    [...(input.modelScope ?? [])],
    [...(input.workspaceScope ?? [])],
    [...(input.ipAllowlist ?? [])]
  ];
}

export class PgServiceAccountStore implements ServiceAccountStore {
  constructor(private readonly pool: Pool) {}

  /** Mutations run on a caller transaction or not at all. */
  private mutationExecutor(tx: DirectoryTx): Executor {
    if (!isPgDirectoryTx(tx))
      throw new Error('transaction handle required by PgServiceAccountStore');
    return tx.client;
  }

  async create(input: ServiceAccountWriteInput, tx: DirectoryTx): Promise<ServiceAccountRecord> {
    const executor = this.mutationExecutor(tx);
    const result = await executor.query<AccountRow>(CREATE_SQL, [
      newServiceAccountId(),
      input.tenantId,
      input.ownerUserId ?? '',
      ...fieldParams(input)
    ]);
    const row = result.rows[0];
    // Zero rows = the owner join rejected the account, not a duplicate id.
    if (!row) {
      throw new ServiceAccountError(
        'invalid',
        'invalid_owner',
        'service account owner must be an active user in the same tenant'
      );
    }
    return toRecord(row);
  }

  async update(
    id: string,
    input: ServiceAccountWriteInput,
    tx: DirectoryTx
  ): Promise<ServiceAccountRecord> {
    const executor = this.mutationExecutor(tx);
    const result = await executor.query<AccountRow>(UPDATE_SQL, [
      input.tenantId,
      id,
      input.ownerUserId ?? '',
      ...fieldParams(input)
    ]);
    const row = result.rows[0];
    if (!row) {
      throw new ServiceAccountError(
        'not_found',
        'service_account_not_found',
        'service account not found'
      );
    }
    return toRecord(row);
  }

  async list(tenantId: string): Promise<ServiceAccountRecord[]> {
    const result = await this.pool.query<AccountRow>(LIST_SQL, [tenantId]);
    return result.rows.map(toRecord);
  }

  async get(tenantId: string, id: string): Promise<ServiceAccountRecord | null> {
    const result = await this.pool.query<AccountRow>(GET_SQL, [tenantId, id]);
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  }

  async authorize(tenantId: string, id: string): Promise<ServiceAccountGrant | null> {
    const result = await this.pool.query<{
      owner_user_id: string | null;
      scopes: unknown;
      endpoint_scope: string[];
      model_scope: string[];
      workspace_scope: string[];
      ip_allowlist: string[];
    }>(AUTHORIZE_SQL, [tenantId, id]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      ownerUserId: row.owner_user_id ?? '',
      scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [],
      endpointScope: row.endpoint_scope ?? [],
      modelScope: row.model_scope ?? [],
      workspaceScope: row.workspace_scope ?? [],
      ipAllowlist: row.ip_allowlist ?? []
    };
  }

  async readPrincipal(query: ServiceAccountReadQuery): Promise<ServiceAccountPrincipal | null> {
    const result = await this.pool.query<AccountRow & { owner_status: string | null }>(
      READ_PRINCIPAL_SQL,
      [query.tenantId, query.subjectId]
    );
    const row = result.rows[0];
    if (!row) return null;
    const workspaceScope = row.workspace_scope ?? [];
    return {
      kind: 'service',
      id: row.id,
      tenantId: row.tenant_id,
      status: row.status,
      revision: Number(row.revision ?? 1),
      ownerUserId: row.owner_user_id ?? '',
      owner: {
        userId: row.owner_user_id ?? '',
        status: (row.owner_status as ServiceAccountPrincipal['owner']['status']) ?? 'missing'
      },
      scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [],
      endpointScope: row.endpoint_scope ?? [],
      modelScope: row.model_scope ?? [],
      workspaceScope,
      ipAllowlist: row.ip_allowlist ?? [],
      workspaceAllowed:
        query.workspaceId === undefined
          ? null
          : workspaceScope.length === 0 || workspaceScope.includes(query.workspaceId)
    };
  }
}
