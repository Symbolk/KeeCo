import { randomBytes } from 'node:crypto';
import type { Pool, QueryResultRow } from 'pg';
import {
  type EnterpriseChannelProvider,
  type ExternalIdentityBinding,
  type ExternalIdentityBindingRepository
} from './channel-binding.js';

/**
 * PostgreSQL-backed external identity binding repository (P19 batch 41) —
 * the durable single source of truth behind the channel binding plane, over
 * the existing identity_external_identities table (0008; no new migration).
 *
 * Fidelity notes against the legacy postgres ExternalIdentityRepository:
 *  - the channel flow keys identities by open_id alone — channel-only
 *    providers have no union_id/org semantics, so the port matches open_id
 *    only (legacy FindByOpenID also matched union_id for OAuth corp flows,
 *    which the channel binding plane never sees);
 *  - the legacy table carried tenant_id on the row; 0008 keeps tenancy on
 *    identity_users, so the port derives the tenant by join — one query for
 *    both the binding and its tenancy;
 *  - Bind enforces the legacy invariant "a user holds at most one binding
 *    per provider" by deleting the user's previous row for that provider
 *    inside the same transaction, then upserts on the (provider, open_id)
 *    unique constraint — the external identity maps to exactly one platform
 *    user, and re-binding moves it;
 *  - the OAuth-only snapshot columns (legacy_user_id, union_id,
 *    email_snapshot, external_org_id) are channel-neutral and written as
 *    empty strings, exactly how a channel-only binding populates the legacy
 *    row's unused snapshot fields.
 */

const SELECT_BY_OPEN_ID = `
SELECT e.identity_user_id, e.provider, e.open_id, e.display_name_snapshot, e.bound_at,
       u.tenant_id
FROM identity_external_identities e
JOIN identity_users u ON u.id = e.identity_user_id
WHERE e.provider = $1 AND e.open_id = $2
LIMIT 1`;

/** Legacy newExternalIdentityID-style row id; the unique pair is (provider, open_id). */
function newBindingId(): string {
  return `channel-ext-${randomBytes(12).toString('hex')}`;
}

function mapRow(row: QueryResultRow): ExternalIdentityBinding {
  return {
    tenantId: String(row['tenant_id']),
    userId: String(row['identity_user_id']),
    provider: String(row['provider']) as EnterpriseChannelProvider,
    openId: String(row['open_id']),
    displayNameSnapshot: String(row['display_name_snapshot']),
    boundAt: row['bound_at'] instanceof Date ? row['bound_at'] : new Date(String(row['bound_at']))
  };
}

export class PgExternalIdentityBindingRepository implements ExternalIdentityBindingRepository {
  constructor(private readonly pool: Pool) {}

  async findByOpenId(
    provider: EnterpriseChannelProvider,
    openId: string
  ): Promise<ExternalIdentityBinding | null> {
    const result = await this.pool.query(SELECT_BY_OPEN_ID, [provider, openId]);
    const row = result.rows[0];
    return row === undefined ? null : mapRow(row);
  }

  async bind(binding: ExternalIdentityBinding): Promise<ExternalIdentityBinding> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // One binding per (user, provider): re-binding a different channel
      // account moves the binding instead of accumulating aliases.
      await client.query(
        `DELETE FROM identity_external_identities WHERE provider = $1 AND identity_user_id = $2`,
        [binding.provider, binding.userId]
      );
      const inserted = await client.query<{ bound_at: Date }>(
        `INSERT INTO identity_external_identities
           (id, identity_user_id, legacy_user_id, provider, open_id, union_id,
            email_snapshot, display_name_snapshot, external_org_id, bound_at)
         VALUES ($1, $2, '', $3, $4, '', '', $5, '', $6)
         ON CONFLICT (provider, open_id) DO UPDATE SET
           identity_user_id = EXCLUDED.identity_user_id,
           display_name_snapshot = EXCLUDED.display_name_snapshot,
           bound_at = EXCLUDED.bound_at
         RETURNING bound_at`,
        [
          newBindingId(),
          binding.userId,
          binding.provider,
          binding.openId,
          binding.displayNameSnapshot,
          binding.boundAt
        ]
      );
      await client.query('COMMIT');
      const row = inserted.rows[0];
      if (row === undefined) throw new Error('identity: channel binding insert returned no row');
      return { ...binding, boundAt: row.bound_at };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
