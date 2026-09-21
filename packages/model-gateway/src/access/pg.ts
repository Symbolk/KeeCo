import type { Pool } from 'pg';
import type { GatewayApiKeyPatch, GatewayApiKeyStore } from './port.js';
import {
  CURRENT_HASH_SCHEME,
  type GatewayApiKeyRecord,
  type GatewayHashScheme,
  type GatewayKeyPurpose,
  type GatewayAppKind
} from './types.js';

interface Row {
  id: string;
  tenant_id: string;
  user_id: string | null;
  name: string;
  token_preview: string;
  token_hash: string;
  scopes: Record<string, unknown>;
  status: GatewayApiKeyRecord['status'];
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

function toRecord(row: Row): GatewayApiKeyRecord {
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
    hashScheme: row.hash_scheme
  };
}

const COLUMNS = `id, tenant_id, user_id, name, token_preview, token_hash, scopes,
  status, expires_at, last_used_at, revoked_at, created_at, updated_at,
  service_account_id, purpose, app_kind, rotation_due_at, replacement_key_id,
  hash_scheme`;

// Pure multi-digest lookup (see port.ts): the usability conditions of the
// legacy findActiveByDigestSQL live in the service so each failure maps to
// its distinct error code. Account liveness for bound keys is the service's
// account-reader check — C5 wires it to the identity service-account
// authority, the same committed state this join would read.
const FIND_BY_HASHES_SQL = `
  SELECT ${COLUMNS} FROM gateway_api_keys
  WHERE token_hash = ANY($1) AND NOT deleted
  LIMIT 1`;

// Legacy casHashSQL: swap the hash only when the row still holds the old one
// and is active and unexpired.
const CAS_HASH_SQL = `
  UPDATE gateway_api_keys
  SET token_hash = $4, hash_scheme = $5, updated_at = $6
  WHERE tenant_id = $1 AND id = $2 AND token_hash = $3
    AND status = 'active' AND NOT deleted
    AND (expires_at IS NULL OR expires_at > $6)`;

/**
 * PostgreSQL gateway key store (0010 + P01c forward-only columns). Hash
 * lookups ride the unique index `gateway_api_keys_hash_idx`; every mutation
 * is tenant-scoped so one tenant can never rotate or revoke another
 * tenant's key. The governed transactional operations live in governed-pg.ts.
 */
export class PgGatewayApiKeyStore implements GatewayApiKeyStore {
  constructor(private readonly pool: Pool) {}

  async insert(record: GatewayApiKeyRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO gateway_api_keys (id, tenant_id, user_id, name, token_preview,
         token_hash, scopes, status, expires_at, last_used_at, revoked_at,
         created_at, updated_at, service_account_id, purpose, app_kind,
         rotation_due_at, replacement_key_id, hash_scheme)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [
        record.id,
        record.tenantId,
        record.userId,
        record.name,
        record.tokenPreview,
        record.tokenHash,
        JSON.stringify(record.scopes),
        record.status,
        record.expiresAt,
        record.lastUsedAt,
        record.revokedAt,
        record.createdAt,
        record.updatedAt,
        record.serviceAccountId ?? null,
        record.purpose ?? 'general',
        record.appKind ?? 'api_key',
        record.rotationDueAt ?? null,
        record.replacementKeyId ?? null,
        record.hashScheme ?? CURRENT_HASH_SCHEME
      ]
    );
  }

  async findByHash(tokenHash: string): Promise<GatewayApiKeyRecord | undefined> {
    const result = await this.pool.query<Row>(
      `SELECT ${COLUMNS} FROM gateway_api_keys WHERE token_hash = $1 AND NOT deleted`,
      [tokenHash]
    );
    return result.rows[0] ? toRecord(result.rows[0]) : undefined;
  }

  async findByHashes(tokenHashes: readonly string[]): Promise<GatewayApiKeyRecord | undefined> {
    const result = await this.pool.query<Row>(FIND_BY_HASHES_SQL, [[...tokenHashes]]);
    return result.rows[0] ? toRecord(result.rows[0]) : undefined;
  }

  async findById(tenantId: string, id: string): Promise<GatewayApiKeyRecord | undefined> {
    const result = await this.pool.query<Row>(
      `SELECT ${COLUMNS} FROM gateway_api_keys WHERE tenant_id = $1 AND id = $2 AND NOT deleted`,
      [tenantId, id]
    );
    return result.rows[0] ? toRecord(result.rows[0]) : undefined;
  }

  async update(tenantId: string, id: string, patch: GatewayApiKeyPatch): Promise<void> {
    const sets: string[] = ['updated_at = $1'];
    const params: unknown[] = [patch.updatedAt];
    if (patch.status !== undefined) {
      params.push(patch.status);
      sets.push(`status = $${params.length}`);
    }
    if (patch.tokenHash !== undefined) {
      params.push(patch.tokenHash);
      sets.push(`token_hash = $${params.length}`);
    }
    if (patch.tokenPreview !== undefined) {
      params.push(patch.tokenPreview);
      sets.push(`token_preview = $${params.length}`);
    }
    if (patch.lastUsedAt !== undefined) {
      params.push(patch.lastUsedAt);
      sets.push(`last_used_at = $${params.length}`);
    }
    if (patch.revokedAt !== undefined) {
      params.push(patch.revokedAt);
      sets.push(`revoked_at = $${params.length}`);
    }
    if (patch.rotationDueAt !== undefined) {
      params.push(patch.rotationDueAt);
      sets.push(`rotation_due_at = $${params.length}`);
    }
    if (patch.replacementKeyId !== undefined) {
      params.push(patch.replacementKeyId);
      sets.push(`replacement_key_id = $${params.length}`);
    }
    if (patch.hashScheme !== undefined) {
      params.push(patch.hashScheme);
      sets.push(`hash_scheme = $${params.length}`);
    }
    params.push(tenantId, id);
    await this.pool.query(
      `UPDATE gateway_api_keys SET ${sets.join(', ')}
       WHERE tenant_id = $${params.length - 1} AND id = $${params.length} AND NOT deleted`,
      params
    );
  }

  async compareAndSwapHash(
    tenantId: string,
    id: string,
    expectedTokenHash: string,
    nextTokenHash: string,
    nextScheme: GatewayHashScheme,
    updatedAt: string
  ): Promise<boolean> {
    const result = await this.pool.query(CAS_HASH_SQL, [
      tenantId,
      id,
      expectedTokenHash,
      nextTokenHash,
      nextScheme,
      updatedAt
    ]);
    return (result.rowCount ?? 0) === 1;
  }

  async list(tenantId: string): Promise<GatewayApiKeyRecord[]> {
    const result = await this.pool.query<Row>(
      `SELECT ${COLUMNS} FROM gateway_api_keys
       WHERE tenant_id = $1 AND NOT deleted ORDER BY created_at, id`,
      [tenantId]
    );
    return result.rows.map(toRecord);
  }
}
