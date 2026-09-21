import { createHash } from 'node:crypto';
import type { Pool, QueryResultRow } from 'pg';
import type { ObjectStore } from '@keeco/storage';
import { encodeTraceArchive } from './codec.js';
import { traceArchiveKey } from './keys.js';
import type { TraceRow } from './pg-store.js';

/**
 * Rolling trace archiver (追踪板块存储优化). Completed traces older than
 * hotRetentionDays move from the request_traces hot table to object storage:
 *
 *   select due rows → encode+gzip → store.put (OUTSIDE any transaction)
 *   → one transaction: DELETE due rows RETURNING → INSERT ledger for the
 *     actually-deleted ids only → COMMIT.
 *
 * Crash safety at every point: objects without ledger rows are orphans that
 * the next run overwrites at the same deterministic key; the DELETE re-checks
 * the due condition so a trace that raced back to life (completed_at moved)
 * is neither deleted nor ledgered. Re-runs converge (ledger insert is
 * ON CONFLICT DO NOTHING) — no smoke data, hot rows never leave before their
 * verified copy exists in object storage.
 */

export interface ArchiveDueTracesOptions {
  readonly pool: Pool;
  readonly store: ObjectStore;
  readonly tenantId: string;
  readonly hotRetentionDays: number;
  readonly batchLimit?: number;
}

export interface ArchiveDueTracesRun {
  /** Default dry-run: report what would move, write nothing. */
  readonly apply?: boolean;
  readonly now?: Date;
}

export interface ArchiveDueTracesReport {
  readonly mode: 'dry-run' | 'apply';
  readonly tenantId: string;
  readonly cutoff: string;
  readonly scanned: number;
  readonly uploaded: number;
  readonly ledgerRows: number;
  readonly deleted: number;
  readonly bytes: number;
  readonly tokenSumSource: string;
  readonly tokenSumLedger: string;
  readonly reconciled: boolean;
}

const DUE_SQL = `SELECT * FROM request_traces
  WHERE tenant_id = $1 AND completed_at IS NOT NULL AND completed_at < $2
  ORDER BY completed_at, request_id
  LIMIT $3`;

export async function archiveDueTraces(
  options: ArchiveDueTracesOptions,
  run: ArchiveDueTracesRun = {}
): Promise<ArchiveDueTracesReport> {
  const now = run.now ?? new Date();
  const cutoff = new Date(now.getTime() - options.hotRetentionDays * 86_400_000);
  const limit = options.batchLimit ?? 500;
  const selected = await options.pool.query<TraceRow>(DUE_SQL, [
    options.tenantId,
    cutoff.toISOString(),
    limit
  ]);
  const rows = selected.rows;
  const tokenSumSource = rows.reduce((sum, row) => sum + BigInt(row.total_tokens), 0n).toString();

  if (!run.apply) {
    return {
      mode: 'dry-run',
      tenantId: options.tenantId,
      cutoff: cutoff.toISOString(),
      scanned: rows.length,
      uploaded: 0,
      ledgerRows: 0,
      deleted: 0,
      bytes: 0,
      tokenSumSource,
      tokenSumLedger: '0',
      reconciled: rows.length === 0
    };
  }

  // Upload first, outside any transaction. Same key every run → idempotent.
  const encoded: { row: TraceRow; key: string; body: Buffer }[] = [];
  for (const row of rows) {
    const archive = encodeTraceArchive(row, now);
    const key = traceArchiveKey(row.tenant_id, row.created_at, row.request_id);
    await options.store.put(key, archive.body);
    encoded.push({ row, key, body: archive.body });
  }

  // One transaction: delete only rows still due; ledger exactly the deleted.
  const client = await options.pool.connect();
  let deletedIds: string[];
  try {
    await client.query('BEGIN');
    const removed = await client.query<QueryResultRow & { request_id: string }>(
      `DELETE FROM request_traces
        WHERE tenant_id = $1 AND completed_at IS NOT NULL AND completed_at < $2
          AND request_id = ANY($3)
        RETURNING request_id`,
      [options.tenantId, cutoff.toISOString(), encoded.map((e) => e.row.request_id)]
    );
    deletedIds = removed.rows.map((r) => r.request_id);
    const deletedSet = new Set(deletedIds);
    const deletedEncoded = encoded.filter((e) => deletedSet.has(e.row.request_id));
    for (const { row, key, body } of deletedEncoded) {
      await client.query(
        `INSERT INTO trace_archive_ledger (
           tenant_id, request_id, archive_key, sha256, bytes, source, user_id,
           user_display_name, model_catalog_id, status, prompt_tokens,
           completion_tokens, total_tokens, cost_cents, cost_currency,
           latency_ms, created_at
         ) VALUES ($1,$2,$3,$4,$5,'hot',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (tenant_id, request_id) DO NOTHING`,
        [
          options.tenantId,
          row.request_id,
          key,
          // Integrity anchors the stored gzip bytes, matching cold reads.
          createHash('sha256').update(body).digest('hex'),
          body.length,
          row.user_id,
          null, // display name resolved at read time via identity_users
          row.model_catalog_id,
          row.status,
          row.prompt_tokens,
          row.completion_tokens,
          row.total_tokens,
          row.cost_cents,
          row.cost_currency,
          row.latency_ms,
          row.created_at
        ]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  const ledgerSum = await options.pool.query<{ token_sum: string | null }>(
    `SELECT sum(total_tokens)::text AS token_sum
       FROM trace_archive_ledger
      WHERE tenant_id = $1 AND request_id = ANY($2)`,
    [options.tenantId, deletedIds]
  );
  const tokenSumLedger = ledgerSum.rows[0]?.token_sum ?? '0';
  return {
    mode: 'apply',
    tenantId: options.tenantId,
    cutoff: cutoff.toISOString(),
    scanned: rows.length,
    uploaded: encoded.length,
    ledgerRows: deletedIds.length,
    deleted: deletedIds.length,
    bytes: encoded.reduce((sum, e) => sum + e.body.length, 0),
    tokenSumSource,
    tokenSumLedger,
    reconciled: tokenSumLedger === tokenSumSource
  };
}
