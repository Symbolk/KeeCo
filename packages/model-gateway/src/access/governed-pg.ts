import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import type {
  GatewayKeyAuditEntry,
  GatewayKeyAuditWriter,
  GatewayKeyTransactor,
  GatewayKeyTx,
  GovernedKeyStore
} from './governed.js';
import {
  CURRENT_HASH_SCHEME,
  type GatewayApiKeyRecord,
  type GatewayHashScheme,
  type GatewayKeyPurpose,
  type GatewayAppKind
} from './types.js';

/**
 * PostgreSQL governed-key backend, statement-level port of the legacy
 * gateway key writer SQL:
 *
 * - insert is legacy insertSQL (plus the P01c forward-only columns);
 * - revokeTenantKey is revokeTenantSQL: tenant + service_account_id + id,
 *   status='active', NOT deleted → revoked;
 * - markRotationDue is markTenantRotationSQL: sets rotation_due_at on the
 *   still-active old key — it stays valid until the deadline passes;
 * - locateServiceAccount is locateAccountSQL (service_account_id IS NOT
 *   NULL), the key→account locator behind rotate/revoke;
 * - revokeDueRotations is the sweeper that revokes past-deadline keys;
 * - the audit writer records into identity_audit_log — ONE audit table for
 *   the whole system, gateway actions namespaced gateway.tenant_api_key.* —
 *   strictly on the caller's transaction, never a bare pool.
 *
 * Every write port rejects null/undefined/foreign transaction handles
 * before any SQL runs (P01b discipline); an identity DirectoryTx is a
 * foreign handle here, and vice versa.
 */

interface Executor {
  query<R extends QueryResultRow>(sql: string, values: readonly unknown[]): Promise<QueryResult<R>>;
}

interface KeyRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  user_id: string | null;
  name: string;
  token_preview: string;
  token_hash: string;
  scopes: Record<string, unknown>;
  status: 'active' | 'revoked';
  expires_at: Date | null;
  last_used_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
  updated_at: Date;
  service_account_id: string | null;
  purpose: GatewayKeyPurpose;
  app_kind: GatewayAppKind;
  rotation_due_at: Date | null;
  replacement_key_id: string | null;
  hash_scheme: GatewayHashScheme;
}

function toKeyRecord(row: KeyRow): GatewayApiKeyRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    userId: row.user_id,
    name: row.name,
    tokenPreview: row.token_preview,
    tokenHash: row.token_hash,
    scopes: row.scopes,
    status: row.status,
    expiresAt: row.expires_at?.toISOString() ?? null,
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    serviceAccountId: row.service_account_id,
    purpose: row.purpose,
    appKind: row.app_kind,
    rotationDueAt: row.rotation_due_at?.toISOString() ?? null,
    replacementKeyId: row.replacement_key_id,
    hashScheme: row.hash_scheme ?? CURRENT_HASH_SCHEME
  };
}

/** Concrete transaction handle carrying the checked-out client. */
export interface PgGatewayKeyTx extends GatewayKeyTx {
  readonly client: PoolClient;
}

function isPgGatewayKeyTx(tx: unknown): tx is PgGatewayKeyTx {
  return typeof tx === 'object' && tx !== null && 'client' in tx && 'gatewayKeyTx' in tx;
}

const INSERT_SQL = `
  INSERT INTO gateway_api_keys
    (id, tenant_id, user_id, name, token_preview, token_hash, scopes, status,
     expires_at, last_used_at, revoked_at, created_at, updated_at,
     service_account_id, purpose, app_kind, rotation_due_at, replacement_key_id, hash_scheme)
  VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'active',$8,NULL,NULL,$9,$9,$10,$11,$12,NULL,NULL,$13)`;

const REVOKE_TENANT_SQL = `
  UPDATE gateway_api_keys
  SET status = 'revoked', revoked_at = $4, updated_at = $4
  WHERE tenant_id = $1 AND service_account_id = $2 AND id = $3
    AND status = 'active' AND NOT deleted
  RETURNING id, tenant_id, user_id, name, token_preview, token_hash, scopes,
    status, expires_at, last_used_at, revoked_at, created_at, updated_at,
    service_account_id, purpose, app_kind, rotation_due_at, replacement_key_id, hash_scheme`;

const MARK_ROTATION_SQL = `
  UPDATE gateway_api_keys
  SET rotation_due_at = $4, replacement_key_id = $5, updated_at = $4
  WHERE tenant_id = $1 AND service_account_id = $2 AND id = $3
    AND status = 'active' AND NOT deleted
  RETURNING id, tenant_id, user_id, name, token_preview, token_hash, scopes,
    status, expires_at, last_used_at, revoked_at, created_at, updated_at,
    service_account_id, purpose, app_kind, rotation_due_at, replacement_key_id, hash_scheme`;

const LOCATE_SQL = `
  SELECT service_account_id::text AS account_id
  FROM gateway_api_keys
  WHERE tenant_id = $1 AND id = $2 AND service_account_id IS NOT NULL AND NOT deleted`;

// Round 20 FK ordering: rotate must read the held row's effective scopes and
// INSERT the successor BEFORE the markRotationDue link update — the
// replacement_key_id FK is immediate, so mark-before-insert is a 23503.
// Like locateServiceAccount, this is a bare pool read (no usability filters):
// the transaction's own MARK_ROTATION_SQL WHERE clause stays the eligibility
// authority, and a failed mark rolls the successor insert back.
const FIND_KEY_SQL = `
  SELECT id, tenant_id, user_id, name, token_preview, token_hash, scopes,
    status, expires_at, last_used_at, revoked_at, created_at, updated_at,
    service_account_id, purpose, app_kind, rotation_due_at, replacement_key_id, hash_scheme
  FROM gateway_api_keys
  WHERE tenant_id = $1 AND id = $2 AND NOT deleted`;

const REVOKE_DUE_SQL = `
  UPDATE gateway_api_keys
  SET status = 'revoked', revoked_at = COALESCE(revoked_at, $1), updated_at = $1
  WHERE status = 'active' AND NOT deleted
    AND rotation_due_at IS NOT NULL AND rotation_due_at <= $1`;

const AUDIT_SQL = `
  INSERT INTO identity_audit_log
    (tenant_id, actor_user_id, actor_kind, actor_subject_id, action,
     resource_type, resource_id, ip_address, user_agent, payload, created_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,NULL,$8::jsonb,$9)`;

export class PgGatewayKeyTransactor implements GatewayKeyTransactor {
  constructor(private readonly pool: Pool) {}

  async within<T>(work: (tx: GatewayKeyTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work({ gatewayKeyTx: 'gateway-key-tx', client } as PgGatewayKeyTx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Connection is being discarded; the original failure is the answer.
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

export class PgGatewayKeyAuditWriter implements GatewayKeyAuditWriter {
  constructor() {}

  async record(entry: GatewayKeyAuditEntry, tx: GatewayKeyTx): Promise<void> {
    if (!isPgGatewayKeyTx(tx)) {
      throw new Error('transaction handle required by PgGatewayKeyAuditWriter');
    }
    // Actor split (plan §5): management entries keep the user id; service
    // entries carry a NULL actor_user_id with the subject in actor_subject_id.
    const actorKind = entry.actorKind ?? (entry.actorUserId != null ? 'user' : 'service');
    await tx.client.query(AUDIT_SQL, [
      entry.tenantId,
      entry.actorUserId ?? null,
      actorKind,
      entry.actorSubjectId ?? null,
      entry.action,
      entry.resourceType,
      entry.resourceId,
      JSON.stringify(entry.payload),
      entry.at
    ]);
  }
}

export class PgGovernedKeyStore implements GovernedKeyStore {
  constructor(private readonly pool: Pool) {}

  private writeExecutor(tx: GatewayKeyTx): Executor {
    if (!isPgGatewayKeyTx(tx)) {
      throw new Error('transaction handle required by PgGovernedKeyStore');
    }
    return tx.client;
  }

  async insertKey(record: GatewayApiKeyRecord, tx: GatewayKeyTx): Promise<void> {
    await this.writeExecutor(tx).query(INSERT_SQL, [
      record.id,
      record.tenantId,
      record.userId,
      record.name,
      record.tokenPreview,
      record.tokenHash,
      JSON.stringify(record.scopes),
      record.expiresAt,
      record.createdAt,
      record.serviceAccountId ?? null,
      record.purpose ?? 'general',
      record.appKind ?? 'api_key',
      record.hashScheme ?? CURRENT_HASH_SCHEME
    ]);
  }

  async revokeTenantKey(
    tenantId: string,
    serviceAccountId: string,
    keyId: string,
    revokedAt: string,
    tx: GatewayKeyTx
  ): Promise<GatewayApiKeyRecord | null> {
    const result = await this.writeExecutor(tx).query<KeyRow>(REVOKE_TENANT_SQL, [
      tenantId,
      serviceAccountId,
      keyId,
      revokedAt
    ]);
    return result.rows[0] ? toKeyRecord(result.rows[0]) : null;
  }

  async markRotationDue(
    tenantId: string,
    serviceAccountId: string,
    keyId: string,
    rotationDueAt: string,
    replacementKeyId: string,
    tx: GatewayKeyTx
  ): Promise<GatewayApiKeyRecord | null> {
    const result = await this.writeExecutor(tx).query<KeyRow>(MARK_ROTATION_SQL, [
      tenantId,
      serviceAccountId,
      keyId,
      rotationDueAt,
      replacementKeyId
    ]);
    return result.rows[0] ? toKeyRecord(result.rows[0]) : null;
  }

  async locateServiceAccount(tenantId: string, keyId: string): Promise<string | null> {
    const result = await this.pool.query<{ account_id: string }>(LOCATE_SQL, [tenantId, keyId]);
    return result.rows[0]?.account_id ?? null;
  }

  async findKey(tenantId: string, keyId: string): Promise<GatewayApiKeyRecord | null> {
    const result = await this.pool.query<KeyRow>(FIND_KEY_SQL, [tenantId, keyId]);
    return result.rows[0] ? toKeyRecord(result.rows[0]) : null;
  }

  async revokeDueRotations(now: string): Promise<number> {
    const result = await this.pool.query(REVOKE_DUE_SQL, [now]);
    return result.rowCount ?? 0;
  }
}
