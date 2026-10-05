import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { UsageEventInput } from './types.js';
import {
  deserializeOutboxEvent,
  serializeOutboxEvent,
  type UsageOutboxEntry,
  type UsageOutboxStore
} from './outbox.js';

interface Row {
  id: string;
  event: unknown;
  attempts: number;
  last_error: string | null;
  next_attempt_at: Date;
  created_at: Date;
}

function toEntry(row: Row): UsageOutboxEntry {
  return {
    id: row.id,
    event: deserializeOutboxEvent(row.event),
    attempts: row.attempts,
    lastError: row.last_error,
    nextAttemptAt: row.next_attempt_at.toISOString(),
    createdAt: row.created_at.toISOString()
  };
}

/**
 * PostgreSQL outbox (migration 0011). Claims use SELECT ... FOR UPDATE SKIP
 * LOCKED inside a transaction with a visibility lease (next_attempt_at pushed
 * out), so concurrent flushers never double-claim and a crashed flusher's
 * entries become visible again after the lease.
 */
export class PgUsageOutboxStore implements UsageOutboxStore {
  constructor(private readonly pool: Pool) {}

  async enqueue(event: UsageEventInput, now: string): Promise<void> {
    await this.pool.query(
      'INSERT INTO usage_outbox (id, event, next_attempt_at, created_at) VALUES ($1, $2, $3, $4)',
      [newEntityId(), JSON.stringify(serializeOutboxEvent(event)), now, now]
    );
  }

  async claimDue(limit: number, now: string, leaseMs: number): Promise<UsageOutboxEntry[]> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<Row>(
        `UPDATE usage_outbox
         SET next_attempt_at = $1::timestamptz + ($2 || ' milliseconds')::interval
         WHERE id IN (
           SELECT id FROM usage_outbox
           WHERE next_attempt_at <= $1::timestamptz
           ORDER BY id
           LIMIT $3
           FOR UPDATE SKIP LOCKED
         )
         RETURNING id, event, attempts, last_error, next_attempt_at, created_at`,
        [now, String(leaseMs), limit]
      );
      await client.query('COMMIT');
      return result.rows.map(toEntry);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async markDelivered(id: string): Promise<void> {
    await this.pool.query('DELETE FROM usage_outbox WHERE id = $1', [id]);
  }

  async markFailed(
    id: string,
    attempts: number,
    error: string,
    nextAttemptAt: string
  ): Promise<void> {
    await this.pool.query(
      'UPDATE usage_outbox SET attempts = $2, last_error = $3, next_attempt_at = $4 WHERE id = $1',
      [id, attempts, error, nextAttemptAt]
    );
  }

  async pendingCount(): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM usage_outbox'
    );
    return Number(result.rows[0]?.count ?? 0);
  }
}
