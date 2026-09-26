import type { Pool, QueryResultRow } from 'pg';

export interface PluginOwnerClaim {
  readonly installationId: string;
  readonly ownerId: string;
  readonly fence: number;
  readonly leaseExpiresAt: Date;
}

export interface PluginOwnerStatus {
  readonly preparing: number;
  readonly active: number;
  readonly releaseFailed: number;
  readonly released: number;
  readonly expired: number;
  readonly legacyUnconfirmed: boolean;
}

export interface PluginOwnerStore {
  claim(
    tenantId: string,
    installationId: string,
    ownerId: string,
    now: Date,
    ttlMs: number
  ): Promise<PluginOwnerClaim>;
  ready(claim: PluginOwnerClaim, now: Date): Promise<boolean>;
  renew(claim: PluginOwnerClaim, now: Date, ttlMs: number): Promise<boolean>;
  released(claim: PluginOwnerClaim, now: Date): Promise<boolean>;
  failed(claim: PluginOwnerClaim): Promise<boolean>;
  outstanding(installationId: string): Promise<number>;
  status(tenantId: string, installationId: string, now: Date): Promise<PluginOwnerStatus>;
  releaseTargets(ownerId: string): Promise<PluginOwnerClaim[]>;
  finalizeReady(limit: number, now: Date): Promise<number>;
}

interface OwnerRow extends QueryResultRow {
  installation_id: string;
  owner_id: string;
  fence: string | number;
  lease_expires_at: Date;
}

const claimOf = (row: OwnerRow): PluginOwnerClaim => ({
  installationId: row.installation_id,
  ownerId: row.owner_id,
  fence: Number(row.fence),
  leaseExpiresAt: row.lease_expires_at
});

function assertTtl(ttlMs: number): void {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 || ttlMs > 300_000)
    throw new Error('Plugin owner lease TTL is invalid');
}

/** PostgreSQL owns the fencing generation; expiry never implies release. */
export class PgPluginOwnerStore implements PluginOwnerStore {
  constructor(private readonly pool: Pool) {}

  async claim(
    tenantId: string,
    installationId: string,
    ownerId: string,
    now: Date,
    ttlMs: number
  ): Promise<PluginOwnerClaim> {
    assertTtl(ttlMs);
    if (!ownerId.trim()) throw new Error('Plugin owner ID is required');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const installation = await client.query(
        `SELECT id FROM plugin_installations
          WHERE tenant_id = $1 AND id = $2 AND desired_state = 'enabled'
            AND observed_state IN ('activating', 'active') FOR UPDATE`,
        [tenantId, installationId]
      );
      if (installation.rowCount !== 1) throw new Error('Plugin installation is not enabled');
      const row = (
        await client.query<OwnerRow>(
          `INSERT INTO plugin_installation_owners
             (installation_id, owner_id, fence, state, lease_expires_at, acquired_at)
           VALUES ($1, $2, 1, 'preparing', $3, $4)
           ON CONFLICT (installation_id, owner_id) DO UPDATE
             SET fence = plugin_installation_owners.fence + 1,
                 state = 'preparing', lease_expires_at = EXCLUDED.lease_expires_at,
                 acquired_at = EXCLUDED.acquired_at, released_at = NULL
           WHERE plugin_installation_owners.state = 'released'
           RETURNING installation_id, owner_id, fence, lease_expires_at`,
          [installationId, ownerId, new Date(now.getTime() + ttlMs), now]
        )
      ).rows[0];
      if (!row) throw new Error('Plugin owner still holds resources');
      await client.query('COMMIT');
      return claimOf(row);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async ready(claim: PluginOwnerClaim, now: Date): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const installation = await client.query(
        `SELECT id FROM plugin_installations WHERE id = $1
          AND desired_state = 'enabled' AND observed_state = 'active' FOR UPDATE`,
        [claim.installationId]
      );
      if (installation.rowCount !== 1) {
        await client.query('ROLLBACK');
        return false;
      }
      const updated = await client.query(
        `UPDATE plugin_installation_owners SET state = 'active'
          WHERE installation_id = $1 AND owner_id = $2 AND fence = $3
            AND state = 'preparing' AND lease_expires_at > $4`,
        [claim.installationId, claim.ownerId, claim.fence, now]
      );
      await client.query('COMMIT');
      return updated.rowCount === 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async renew(claim: PluginOwnerClaim, now: Date, ttlMs: number): Promise<boolean> {
    assertTtl(ttlMs);
    const result = await this.pool.query(
      `UPDATE plugin_installation_owners SET lease_expires_at = $4
        WHERE installation_id = $1 AND owner_id = $2 AND fence = $3
          AND state IN ('preparing', 'active', 'release_failed')`,
      [claim.installationId, claim.ownerId, claim.fence, new Date(now.getTime() + ttlMs)]
    );
    return result.rowCount === 1;
  }

  async released(claim: PluginOwnerClaim, now: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE plugin_installation_owners SET state = 'released', released_at = $4
        WHERE installation_id = $1 AND owner_id = $2 AND fence = $3
          AND state IN ('preparing', 'active', 'release_failed')`,
      [claim.installationId, claim.ownerId, claim.fence, now]
    );
    return result.rowCount === 1;
  }

  async failed(claim: PluginOwnerClaim): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE plugin_installation_owners SET state = 'release_failed'
        WHERE installation_id = $1 AND owner_id = $2 AND fence = $3
          AND state IN ('preparing', 'active')`,
      [claim.installationId, claim.ownerId, claim.fence]
    );
    return result.rowCount === 1;
  }

  async outstanding(installationId: string): Promise<number> {
    const row = (
      await this.pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM plugin_installation_owners
          WHERE installation_id = $1 AND state <> 'released'`,
        [installationId]
      )
    ).rows[0];
    return Number(row?.count ?? 0);
  }

  async status(tenantId: string, installationId: string, now: Date): Promise<PluginOwnerStatus> {
    const row = (
      await this.pool.query<{
        preparing: string;
        active: string;
        release_failed: string;
        released: string;
        expired: string;
        legacy_unconfirmed: boolean;
      }>(
        `SELECT count(*) FILTER (WHERE o.state = 'preparing')::text AS preparing,
              count(*) FILTER (WHERE o.state = 'active')::text AS active,
              count(*) FILTER (WHERE o.state = 'release_failed')::text AS release_failed,
              count(*) FILTER (WHERE o.state = 'released')::text AS released,
              count(*) FILTER (WHERE o.state <> 'released' AND o.lease_expires_at < $3)::text AS expired,
              bool_or(o.owner_id = 'legacy-unconfirmed' AND o.state <> 'released') AS legacy_unconfirmed
         FROM plugin_installation_owners o
         JOIN plugin_installations i ON i.id = o.installation_id
        WHERE i.tenant_id = $1 AND i.id = $2`,
        [tenantId, installationId, now]
      )
    ).rows[0];
    return {
      preparing: Number(row?.preparing ?? 0),
      active: Number(row?.active ?? 0),
      releaseFailed: Number(row?.release_failed ?? 0),
      released: Number(row?.released ?? 0),
      expired: Number(row?.expired ?? 0),
      legacyUnconfirmed: row?.legacy_unconfirmed ?? false
    };
  }

  async releaseTargets(ownerId: string): Promise<PluginOwnerClaim[]> {
    const rows = await this.pool.query<OwnerRow>(
      `SELECT o.installation_id, o.owner_id, o.fence, o.lease_expires_at
         FROM plugin_installation_owners o
         JOIN plugin_installations i ON i.id = o.installation_id
        WHERE o.owner_id = $1 AND o.state IN ('preparing', 'active', 'release_failed')
          AND i.observed_state = 'releasing'
        ORDER BY i.created_at, i.id LIMIT 100`,
      [ownerId]
    );
    return rows.rows.map(claimOf);
  }

  async finalizeReady(limit: number, now: Date): Promise<number> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500)
      throw new Error('Plugin owner reconciliation limit is invalid');
    const candidates = await this.pool.query<{ id: string }>(
      `SELECT i.id FROM plugin_installations i
        WHERE i.observed_state = 'releasing'
          AND i.desired_state IN ('disabled', 'uninstalled')
          AND NOT EXISTS (
            SELECT 1 FROM plugin_installation_owners o
             WHERE o.installation_id = i.id AND o.state <> 'released'
          )
        ORDER BY i.updated_at, i.id LIMIT $1`,
      [limit]
    );
    let finalized = 0;
    for (const candidate of candidates.rows) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const installation = await client.query(
          `SELECT id FROM plugin_installations
            WHERE id = $1 AND observed_state = 'releasing'
              AND desired_state IN ('disabled', 'uninstalled') FOR UPDATE`,
          [candidate.id]
        );
        if (installation.rowCount === 1) {
          // A second statement after the row lock sees every owner claim that
          // committed before this transition. New claims wait for the lock.
          const outstanding = await client.query(
            `SELECT 1 FROM plugin_installation_owners
              WHERE installation_id = $1 AND state <> 'released' LIMIT 1`,
            [candidate.id]
          );
          if (outstanding.rowCount === 0) {
            await client.query(
              `UPDATE plugin_installations
                  SET observed_state = CASE WHEN desired_state = 'uninstalled'
                                            THEN 'tombstoned' ELSE 'installed_disabled' END,
                      activated_at = NULL,
                      last_error = NULL,
                      revoked_at = CASE WHEN desired_state = 'uninstalled' THEN $2 ELSE revoked_at END,
                      control_version = control_version + 1, updated_at = $2
                WHERE id = $1`,
              [candidate.id, now]
            );
            finalized += 1;
          }
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    }
    return finalized;
  }
}
