import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type {
  AuditEvent,
  AuditPort,
  PolicyRecord,
  PolicyStore,
  PolicyTransaction,
  ProviderKind,
  ProviderRecord,
  SiemEvent
} from './types.js';
import { defaultPolicy, WebSearchError } from './types.js';

function schemaName(schema: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(schema)) throw new Error('invalid database schema');
  return `"${schema}"`;
}
const providerKindSchema = z.enum(['duckduckgo', 'serpapi', 'bing']);
const policyRecordSchema = z.strictObject({
  tenantId: z.string().min(1),
  internetBlacklist: z.array(z.string().min(1).max(253)).max(256),
  internalWhitelist: z.array(z.string().min(1).max(253)).max(256),
  providerKind: providerKindSchema,
  providerEnabled: z.boolean(),
  credentialRef: z.string().min(1).nullable(),
  credentialProvider: providerKindSchema.nullable(),
  providerCredentialPreview: z.string(),
  userRateLimitPerMinute: z.number().int().min(1).max(1000000),
  tenantRateLimitPerMinute: z.number().int().min(1).max(10000000),
  siemWebhookUrl: z.string().max(8192),
  revision: z.number().int().min(1)
});
function policyRow(row: Record<string, unknown>): PolicyRecord {
  const parsed = policyRecordSchema.safeParse(row['policy']);
  if (!parsed.success || parsed.data.tenantId !== row['tenant_id'])
    throw new WebSearchError('unavailable');
  return parsed.data;
}
export class PgPolicyStore implements PolicyStore {
  private readonly schema: string;
  constructor(
    private readonly pool: Pool,
    schema: string,
    private readonly defaultProvider: ProviderKind = 'duckduckgo'
  ) {
    this.schema = schemaName(schema);
  }
  async read(tenantId: string): Promise<PolicyRecord> {
    return this.readWith(this.pool, tenantId);
  }
  private async readWith(db: Pool | PoolClient, tenantId: string): Promise<PolicyRecord> {
    const found = await db.query(
      `SELECT p.tenant_id, p.policy FROM ${this.schema}.identity_tenants t LEFT JOIN ${this.schema}.websearch_policies p ON p.tenant_id=t.id WHERE t.id=$1`,
      [tenantId]
    );
    if (!found.rows.length) throw new WebSearchError('authentication_error');
    const row = found.rows[0] as Record<string, unknown>;
    return row['policy'] === null ? defaultPolicy(tenantId, this.defaultProvider) : policyRow(row);
  }
  async provider(kind: ProviderKind): Promise<ProviderRecord | null> {
    const found = await this.pool.query(
      `SELECT kind, endpoint, enabled FROM ${this.schema}.websearch_providers WHERE kind=$1`,
      [kind]
    );
    if (!found.rows.length) return null;
    const parsed = z
      .strictObject({
        kind: providerKindSchema,
        endpoint: z.string().url().max(8192),
        enabled: z.boolean()
      })
      .safeParse(found.rows[0]);
    if (!parsed.success || parsed.data.kind !== kind) throw new WebSearchError('unavailable');
    return parsed.data;
  }
  async transaction<T>(tenantId: string, work: (tx: PolicyTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      const tenant = await client.query(
        `SELECT id FROM ${this.schema}.identity_tenants WHERE id=$1 FOR UPDATE`,
        [tenantId]
      );
      if (!tenant.rows.length) throw new WebSearchError('authentication_error');
      let open = true;
      try {
        const result = await work({
          tenantId,
          client,
          read: async () => {
            if (!open) throw new WebSearchError('unavailable');
            return this.readWith(client, tenantId);
          },
          save: async (record) => {
            if (!open || record.tenantId !== tenantId) throw new WebSearchError('invalid_request');
            await client.query(
              `INSERT INTO ${this.schema}.websearch_policies (tenant_id, policy, revision) VALUES ($1,$2::jsonb,$3) ON CONFLICT (tenant_id) DO UPDATE SET policy=EXCLUDED.policy, revision=EXCLUDED.revision, updated_at=now()`,
              [tenantId, JSON.stringify(record), record.revision]
            );
          }
        });
        await client.query('COMMIT');
        return result;
      } finally {
        open = false;
      }
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true;
      }
      throw error;
    } finally {
      client.release(broken);
    }
  }
  async enqueue(event: SiemEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO ${this.schema}.websearch_siem_outbox (id,tenant_id,payload,attempts) VALUES ($1,$2,$3::jsonb,0) ON CONFLICT (id) DO NOTHING`,
      [event.id, event.tenantId, JSON.stringify(event.payload)]
    );
  }
  async pending(limit: number): Promise<SiemEvent[]> {
    const result = await this.pool.query(
      `SELECT id, tenant_id AS "tenantId", payload, attempts FROM ${this.schema}.websearch_siem_outbox WHERE next_attempt_at<=now() ORDER BY next_attempt_at,id LIMIT $1`,
      [Math.min(Math.max(limit, 1), 100)]
    );
    return result.rows as SiemEvent[];
  }
  async finish(event: SiemEvent, delivered: boolean): Promise<void> {
    if (delivered)
      await this.pool.query(
        `DELETE FROM ${this.schema}.websearch_siem_outbox WHERE id=$1 AND tenant_id=$2 AND attempts=$3`,
        [event.id, event.tenantId, event.attempts]
      );
    else
      await this.pool.query(
        `UPDATE ${this.schema}.websearch_siem_outbox SET attempts=attempts+1, next_attempt_at=now()+($4 * interval '1 millisecond') WHERE id=$1 AND tenant_id=$2 AND attempts=$3`,
        [
          event.id,
          event.tenantId,
          event.attempts,
          Math.min(3600000, 1000 * 2 ** Math.min(event.attempts, 12))
        ]
      );
  }
}
/** Can be replaced by the platform audit port; the policy transaction client must be preserved. */
export class PgWebSearchAudit implements AuditPort {
  private readonly table: string;
  constructor(
    private readonly pool: Pool,
    schema: string
  ) {
    this.table = `${schemaName(schema)}.websearch_audit`;
  }
  async record(event: AuditEvent, tx?: PolicyTransaction): Promise<void> {
    if (tx && (!tx.client || tx.tenantId !== event.tenantId))
      throw new WebSearchError('unavailable');
    await (tx?.client ?? this.pool).query(
      `INSERT INTO ${this.table} (id,tenant_id,subject_kind,subject_id,action,resource_id,payload,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
      [
        event.id,
        event.tenantId,
        event.subject.kind,
        event.subject.id,
        event.action,
        event.resourceId,
        JSON.stringify(event.payload),
        event.at
      ]
    );
  }
}
