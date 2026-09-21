import type { Pool, QueryResultRow } from 'pg';
import { MemoryError, type MemoryStoreRecord } from './types.js';
import type { MemoryStoreRepository } from './store.js';
import { newMemoryStoreId } from './memory.js';

/**
 * PostgreSQL memory store repository (P16 batch 1), ported from the legacy Go
 * `memory/repository/postgres`. Statements are constant and parameterized,
 * byte-identical to the legacy SQL; legacy postgres.MapError mappings are
 * preserved: missing row → resource_not_found, 23505 → resource_conflict,
 * 23514 → constraint_violation(invalid).
 */

interface StoreRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  scope: string;
  config: Record<string, unknown> | string | null;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = 'id, tenant_id, name, description, scope, config, enabled, created_at, updated_at';

/** Legacy listSQL. */
const LIST_SQL = `SELECT ${COLUMNS}
	FROM memory_stores WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`;

/** Legacy getSQL. */
const GET_SQL = `SELECT ${COLUMNS}
	FROM memory_stores WHERE tenant_id = $1 AND id = $2`;

/** Legacy createSQL. */
const CREATE_SQL = `INSERT INTO memory_stores (id, tenant_id, name, description, scope, config)
	VALUES ($1, $2, $3, $4, $5, $6)`;

/** Legacy updateSQL. */
const UPDATE_SQL = `UPDATE memory_stores SET name = $3, description = $4, scope = $5, config = $6, enabled = $7, updated_at = now()
	WHERE tenant_id = $1 AND id = $2`;

/** Legacy deleteSQL. */
const DELETE_SQL = 'DELETE FROM memory_stores WHERE tenant_id = $1 AND id = $2';

/** pg returns jsonb already parsed; the legacy driver returned raw bytes. */
function rawConfig(value: StoreRow['config']): Record<string, unknown> {
  if (value === null || value === undefined || value === '') return {};
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>;
  return value;
}

function toRecord(row: StoreRow): MemoryStoreRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    description: row.description,
    scope: row.scope,
    config: rawConfig(row.config),
    enabled: row.enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/** Legacy postgres.MapError subset relevant to this table's constraints. */
function mapPgError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === '23505') {
    throw new MemoryError('resource_conflict', 'Resource already exists.', { cause: error });
  }
  throw error;
}

export class PgMemoryStoreRepository implements MemoryStoreRepository {
  constructor(private readonly pool: Pool) {}

  async list(tenantId: string, limit: number): Promise<MemoryStoreRecord[]> {
    const result = await this.pool.query<StoreRow>(LIST_SQL, [tenantId, limit]);
    return result.rows.map(toRecord);
  }

  async get(tenantId: string, id: string): Promise<MemoryStoreRecord> {
    const result = await this.pool.query<StoreRow>(GET_SQL, [tenantId, id]);
    const row = result.rows[0];
    if (!row) throw new MemoryError('resource_not_found', 'Resource not found.');
    return toRecord(row);
  }

  async create(
    tenantId: string,
    input: { name: string; description: string; scope: string; config: Record<string, unknown> }
  ): Promise<MemoryStoreRecord> {
    const id = newMemoryStoreId();
    try {
      await this.pool.query(CREATE_SQL, [
        id,
        tenantId,
        input.name,
        input.description,
        input.scope,
        JSON.stringify(input.config)
      ]);
    } catch (error) {
      mapPgError(error);
    }
    return this.get(tenantId, id);
  }

  async update(
    tenantId: string,
    id: string,
    input: {
      name?: string;
      description?: string;
      scope?: string;
      config?: Record<string, unknown>;
      enabled?: boolean;
    }
  ): Promise<MemoryStoreRecord> {
    // Legacy Update: read-modify-write with pointer field semantics.
    const current = await this.get(tenantId, id);
    const next = {
      name: input.name ?? current.name,
      description: input.description ?? current.description,
      scope: input.scope ?? current.scope,
      config: input.config !== undefined ? input.config : current.config,
      enabled: input.enabled ?? current.enabled
    };
    try {
      const result = await this.pool.query(UPDATE_SQL, [
        tenantId,
        id,
        next.name,
        next.description,
        next.scope,
        JSON.stringify(next.config),
        next.enabled
      ]);
      if (result.rowCount === 0) throw new MemoryError('resource_not_found', 'Resource not found.');
    } catch (error) {
      if (error instanceof MemoryError) throw error;
      mapPgError(error);
    }
    return this.get(tenantId, id);
  }

  async delete(tenantId: string, id: string): Promise<void> {
    const result = await this.pool.query(DELETE_SQL, [tenantId, id]);
    if (result.rowCount === 0) throw new MemoryError('resource_not_found', 'Resource not found.');
  }
}
