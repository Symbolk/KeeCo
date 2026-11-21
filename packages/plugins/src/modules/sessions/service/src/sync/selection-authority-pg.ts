/**
 * PostgreSQL storage for the N5 cloud selection authority.
 *
 * Schema comes from `0279_sync_selection_authorities.sql` (A01 lands the
 * migration); this store creates nothing at runtime and declares no second
 * semantic copy — decoding, the supported-dimension matrix and the
 * effective-change test all live in `selection-authority.ts`. What SQL owns
 * here is atomicity:
 *
 *   - one transaction per mutation with a row lock, so the no-op/revision
 *     decision and the write cannot interleave with a racing writer;
 *   - the revision bump itself (`revision = revision + 1`) and the CAS
 *     predicate (`AND revision = $n`) live in SQL, so two processes that
 *     both decided "this is a change" cannot both write revision N+1;
 *   - a concurrent first write that loses the primary-key race is retried
 *     (bounded), not reported as a conflict: the retry sees the committed
 *     row and applies the same no-op-or-bump rule;
 *   - `updated_at` / `revoked_at` are stamped by the DATABASE clock, matching
 *     the PG watermark discipline — callers never pass a time;
 *   - the physical row is never deleted: revoking writes the tombstone.
 */

import type { Pool, PoolClient } from 'pg';
import { SyncError } from './types.js';
import type { SyncPrincipal, SyncResourceKind } from './types.js';
import type { SyncSelection } from './selection.js';
import {
  authorityStateFromRow,
  normalizeSelectionForKind,
  normalizedSelectionEquals,
  selectionFromNormalized,
  syncSelectionConflict,
  type SyncSelectionAuthorityPort,
  type SyncSelectionAuthorityRow,
  type SyncSelectionAuthorityState
} from './selection-authority.js';

interface AuthorityRow {
  revision: number;
  resource_ids: unknown;
  workspace_ids: unknown;
  since: Date | string | null;
  revoked_at: number | string | null;
}

/** Bound on retries after a lost primary-key race on a first write. */
const INSERT_RACE_RETRIES = 3;

const asRow = (row: AuthorityRow): SyncSelectionAuthorityRow => row;

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';

const jsonOrNull = (values: readonly string[] | null): string | null =>
  values === null ? null : JSON.stringify(values);

const sinceOrNull = (millis: number | null): Date | null =>
  millis === null ? null : new Date(millis);

export class PgSyncSelectionAuthority implements SyncSelectionAuthorityPort {
  constructor(private readonly pool: Pool) {}

  async read(input: {
    tenantId: string;
    principalType: SyncPrincipal['type'];
    principalId: string;
    resourceKind: SyncResourceKind;
  }): Promise<SyncSelectionAuthorityState> {
    const result = await this.pool.query<AuthorityRow>(
      `SELECT revision,resource_ids,workspace_ids,since,revoked_at
         FROM sync_selection_authorities
        WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3 AND resource_kind=$4`,
      [input.tenantId, input.principalType, input.principalId, input.resourceKind]
    );
    const row = result.rows[0];
    if (row === undefined) return { selection: undefined, source: 'default_all', revision: null };
    return authorityStateFromRow(input.resourceKind, asRow(row));
  }

  async write(input: {
    tenantId: string;
    principalType: SyncPrincipal['type'];
    principalId: string;
    resourceKind: SyncResourceKind;
    selection: SyncSelection;
    updatedBy: string;
    ifRevision?: number;
  }): Promise<{ selection: SyncSelection; source: 'explicit'; revision: number }> {
    const normalized = normalizeSelectionForKind(input.resourceKind, input.selection);
    const canonical = selectionFromNormalized(normalized);
    for (let attempt = 0; attempt < INSERT_RACE_RETRIES; attempt += 1) {
      try {
        return await this.transaction(async (client) => {
          const existing = await this.lockRow(client, input);
          if (input.ifRevision !== undefined) {
            if (existing === null)
              throw syncSelectionConflict(
                'No selection authority exists; ifRevision cannot match a missing row'
              );
            if (existing.revision !== input.ifRevision)
              throw syncSelectionConflict('Selection revision changed; reread and merge');
          }
          if (existing === null) {
            const inserted = await client.query<{ revision: number }>(
              `INSERT INTO sync_selection_authorities
                 (tenant_id,principal_type,principal_id,resource_kind,
                  resource_ids,workspace_ids,since,revision,revoked_at,updated_by)
               VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,1,NULL,$8)
               RETURNING revision`,
              [
                input.tenantId,
                input.principalType,
                input.principalId,
                input.resourceKind,
                jsonOrNull(normalized.resourceIds),
                jsonOrNull(normalized.workspaceIds),
                sinceOrNull(normalized.sinceMs),
                input.updatedBy
              ]
            );
            return {
              selection: canonical,
              source: 'explicit' as const,
              revision: inserted.rows[0]!.revision
            };
          }

          const current = authorityStateFromRow(input.resourceKind, asRow(existing));
          if (existing.revoked_at === null && current.selection !== undefined) {
            const prior = normalizeSelectionForKind(input.resourceKind, current.selection);
            if (normalizedSelectionEquals(prior, normalized))
              return {
                selection: canonical,
                source: 'explicit' as const,
                revision: existing.revision
              };
          }

          const updated = await client.query<{ revision: number }>(
            `UPDATE sync_selection_authorities
                SET resource_ids=$5::jsonb,
                    workspace_ids=$6::jsonb,
                    since=$7,
                    revision=revision+1,
                    revoked_at=NULL,
                    updated_at=now(),
                    updated_by=$8
              WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3 AND resource_kind=$4
                AND revision=$9
              RETURNING revision`,
            [
              input.tenantId,
              input.principalType,
              input.principalId,
              input.resourceKind,
              jsonOrNull(normalized.resourceIds),
              jsonOrNull(normalized.workspaceIds),
              sinceOrNull(normalized.sinceMs),
              input.updatedBy,
              existing.revision
            ]
          );
          const revision = updated.rows[0]?.revision;
          if (revision === undefined)
            throw syncSelectionConflict('Selection revision changed; reread and merge');
          return { selection: canonical, source: 'explicit' as const, revision };
        });
      } catch (error) {
        if (isUniqueViolation(error) && attempt < INSERT_RACE_RETRIES - 1) continue;
        throw error;
      }
    }
    throw new SyncError(
      'sync_selection_conflict',
      409,
      'Selection write did not settle after a concurrent first write'
    );
  }

  async revoke(input: {
    tenantId: string;
    principalType: SyncPrincipal['type'];
    principalId: string;
    resourceKind: SyncResourceKind;
    updatedBy: string;
    ifRevision?: number;
  }): Promise<{ source: 'default_all'; revision: number | null }> {
    return this.transaction(async (client) => {
      const existing = await this.lockRow(client, input);
      if (existing === null) {
        if (input.ifRevision !== undefined)
          throw syncSelectionConflict(
            'No selection authority exists; ifRevision cannot match a missing row'
          );
        return { source: 'default_all' as const, revision: null };
      }
      if (input.ifRevision !== undefined && existing.revision !== input.ifRevision)
        throw syncSelectionConflict('Selection revision changed; reread and merge');
      if (existing.revoked_at !== null)
        return { source: 'default_all' as const, revision: existing.revision };

      const updated = await client.query<{ revision: number }>(
        `UPDATE sync_selection_authorities
            SET revoked_at=(extract(epoch FROM now())*1000)::bigint,
                revision=revision+1,
                updated_at=now(),
                updated_by=$5
          WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3 AND resource_kind=$4
            AND revision=$6
          RETURNING revision`,
        [
          input.tenantId,
          input.principalType,
          input.principalId,
          input.resourceKind,
          input.updatedBy,
          existing.revision
        ]
      );
      const revision = updated.rows[0]?.revision;
      if (revision === undefined)
        throw syncSelectionConflict('Selection revision changed; reread and merge');
      return { source: 'default_all' as const, revision };
    });
  }

  private async lockRow(
    client: PoolClient,
    input: {
      tenantId: string;
      principalType: SyncPrincipal['type'];
      principalId: string;
      resourceKind: SyncResourceKind;
    }
  ): Promise<AuthorityRow | null> {
    const result = await client.query<AuthorityRow>(
      `SELECT revision,resource_ids,workspace_ids,since,revoked_at
         FROM sync_selection_authorities
        WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3 AND resource_kind=$4
        FOR UPDATE`,
      [input.tenantId, input.principalType, input.principalId, input.resourceKind]
    );
    return result.rows[0] ?? null;
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // The work error is the one worth surfacing.
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
