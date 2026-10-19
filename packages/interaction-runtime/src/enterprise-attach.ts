/**
 * Enterprise attach endpoint registry (WP12 step 1, design §13.1).
 *
 * One row is one tenant-scoped browser attach endpoint an enterprise admin
 * registered — the DB-backed counterpart of the host config registry
 * (§10.3). Membership is the sole entitlement: consumers resolve refs by
 * joining the caller's LIVE account memberships, so a left/suspended member
 * or a revoked row drops out of the next resolution with no cache to
 * invalidate (A23). This module owns only the registry rows; who may see
 * them is identity's question and stays at the composition boundary.
 */

import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';

export interface EnterpriseAttachEndpointRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly ref: string;
  readonly url: string;
  readonly createdByAccountId: string;
  readonly createdAt: string;
  readonly revokedAt: string | null;
}

export type EnterpriseAttachRegisterResult =
  | { registered: true; record: EnterpriseAttachEndpointRecord }
  | { registered: false; reason: 'duplicate_ref' };

export interface EnterpriseAttachEndpointStore {
  /** Register one endpoint under a tenant. An ACTIVE row already owning the
   * ref refuses; a revoked row keeps its history and the ref re-registers
   * as a fresh row. */
  register(input: {
    tenantId: string;
    ref: string;
    url: string;
    createdByAccountId: string;
    now?: string;
  }): Promise<EnterpriseAttachRegisterResult>;
  /** Soft-revoke by id; null when the id does not belong to the tenant or
   * the row is already revoked (an inactive endpoint is "not found" to the
   * admin face, so a repeated revoke cannot hide a typo). */
  revoke(input: {
    tenantId: string;
    id: string;
    now?: string;
  }): Promise<EnterpriseAttachEndpointRecord | null>;
  /** The overlay resolution set: active endpoints across the given tenants. */
  listActive(tenantIds: readonly string[]): Promise<EnterpriseAttachEndpointRecord[]>;
  /** Admin listing: every endpoint of one tenant, revoked included. */
  list(tenantId: string): Promise<EnterpriseAttachEndpointRecord[]>;
}

const columns = `id, tenant_id, ref, url, created_by_account,
  created_at::text AS created_at, revoked_at::text AS revoked_at`;

interface EndpointRow {
  readonly id: string;
  readonly tenant_id: string;
  readonly ref: string;
  readonly url: string;
  readonly created_by_account: string;
  readonly created_at: string;
  readonly revoked_at: string | null;
}

const mapRecord = (row: EndpointRow): EnterpriseAttachEndpointRecord => ({
  id: row.id,
  tenantId: row.tenant_id,
  ref: row.ref,
  url: row.url,
  createdByAccountId: row.created_by_account,
  createdAt: row.created_at,
  revokedAt: row.revoked_at
});

export class InMemoryEnterpriseAttachEndpointStore implements EnterpriseAttachEndpointStore {
  private readonly rows = new Map<string, EnterpriseAttachEndpointRecord>();

  async register(input: {
    tenantId: string;
    ref: string;
    url: string;
    createdByAccountId: string;
    now?: string;
  }): Promise<EnterpriseAttachRegisterResult> {
    const duplicate = [...this.rows.values()].some(
      (row) => row.tenantId === input.tenantId && row.ref === input.ref && row.revokedAt === null
    );
    if (duplicate) return { registered: false, reason: 'duplicate_ref' };
    const record: EnterpriseAttachEndpointRecord = {
      id: newEntityId(),
      tenantId: input.tenantId,
      ref: input.ref,
      url: input.url,
      createdByAccountId: input.createdByAccountId,
      createdAt: input.now ?? new Date().toISOString(),
      revokedAt: null
    };
    this.rows.set(record.id, record);
    return { registered: true, record };
  }

  async revoke(input: {
    tenantId: string;
    id: string;
    now?: string;
  }): Promise<EnterpriseAttachEndpointRecord | null> {
    const row = this.rows.get(input.id);
    if (!row || row.tenantId !== input.tenantId || row.revokedAt !== null) return null;
    const revoked = { ...row, revokedAt: input.now ?? new Date().toISOString() };
    this.rows.set(row.id, revoked);
    return revoked;
  }

  async listActive(tenantIds: readonly string[]): Promise<EnterpriseAttachEndpointRecord[]> {
    const tenants = new Set(tenantIds);
    return [...this.rows.values()]
      .filter((row) => tenants.has(row.tenantId) && row.revokedAt === null)
      .sort((a, b) =>
        a.tenantId === b.tenantId
          ? a.ref.localeCompare(b.ref)
          : a.tenantId.localeCompare(b.tenantId)
      );
  }

  async list(tenantId: string): Promise<EnterpriseAttachEndpointRecord[]> {
    return [...this.rows.values()]
      .filter((row) => row.tenantId === tenantId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }
}

export class PgEnterpriseAttachEndpointStore implements EnterpriseAttachEndpointStore {
  constructor(private readonly pool: Pool) {}

  async register(input: {
    tenantId: string;
    ref: string;
    url: string;
    createdByAccountId: string;
    now?: string;
  }): Promise<EnterpriseAttachRegisterResult> {
    // The partial unique index (active rows only) arbitrates: DO NOTHING
    // skips exactly when an ACTIVE row already owns the ref — revoked
    // history never blocks a re-registration and never gets overwritten.
    const result = await this.pool.query<EndpointRow>(
      `INSERT INTO interaction_enterprise_attach_endpoints
         (id, tenant_id, ref, url, created_by_account, created_at)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, now()))
       ON CONFLICT (tenant_id, ref) WHERE revoked_at IS NULL DO NOTHING
       RETURNING ${columns}`,
      [
        newEntityId(),
        input.tenantId,
        input.ref,
        input.url,
        input.createdByAccountId,
        input.now ?? null
      ]
    );
    if (result.rows.length === 0) return { registered: false, reason: 'duplicate_ref' };
    return { registered: true, record: mapRecord(result.rows[0]!) };
  }

  async revoke(input: {
    tenantId: string;
    id: string;
    now?: string;
  }): Promise<EnterpriseAttachEndpointRecord | null> {
    const result = await this.pool.query<EndpointRow>(
      `UPDATE interaction_enterprise_attach_endpoints
       SET revoked_at = COALESCE($3::timestamptz, now())
       WHERE id=$2 AND tenant_id=$1 AND revoked_at IS NULL
       RETURNING ${columns}`,
      [input.tenantId, input.id, input.now ?? null]
    );
    const row = result.rows[0];
    return row ? mapRecord(row) : null;
  }

  async listActive(tenantIds: readonly string[]): Promise<EnterpriseAttachEndpointRecord[]> {
    if (tenantIds.length === 0) return [];
    const result = await this.pool.query<EndpointRow>(
      `SELECT ${columns} FROM interaction_enterprise_attach_endpoints
       WHERE revoked_at IS NULL AND tenant_id = ANY($1::text[])
       ORDER BY tenant_id, ref`,
      [[...tenantIds]]
    );
    return result.rows.map(mapRecord);
  }

  async list(tenantId: string): Promise<EnterpriseAttachEndpointRecord[]> {
    const result = await this.pool.query<EndpointRow>(
      `SELECT ${columns} FROM interaction_enterprise_attach_endpoints
       WHERE tenant_id=$1
       ORDER BY created_at, id`,
      [tenantId]
    );
    return result.rows.map(mapRecord);
  }
}
