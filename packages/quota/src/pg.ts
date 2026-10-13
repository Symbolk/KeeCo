import type { Pool } from 'pg';
import { PgFairScheduler } from '@keeco/storage';
import type { RateWindowFactory, RateWindowStatus } from './index.js';
import { PgBudgetReservations } from './reservations.js';

/** Atomic shared windows when the API and workers share PostgreSQL without Redis. */
export function createPgRateWindows(pool: Pool): RateWindowFactory {
  return {
    scheduler: new PgFairScheduler(pool),
    reservations: new PgBudgetReservations(pool),
    forTenant: (tenantId) => ({
      async consume(bucket, limit, windowMs, amount = 1) {
        if (
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          !Number.isSafeInteger(windowMs) ||
          windowMs < 1 ||
          !Number.isSafeInteger(amount) ||
          amount < 1
        )
          throw new Error('Quota limit, window and amount must be positive integers');
        // The counter cap keeps a refused window's growth bounded (limit +
        // one full spend) while `consumed <= limit` stays the decision —
        // with amounts, a single call larger than the whole limit refuses.
        const result = await pool.query<{ consumed: string; window_start: string }>(
          `INSERT INTO quota_rate_windows (tenant_id,bucket,window_ms,window_start,consumed)
           VALUES ($1,$2,$3::bigint,floor(extract(epoch from clock_timestamp()) * 1000 / $3::bigint)::bigint * $3::bigint,$5::bigint)
           ON CONFLICT (tenant_id,bucket,window_ms) DO UPDATE SET
             consumed=CASE WHEN quota_rate_windows.window_start=excluded.window_start
               THEN LEAST(quota_rate_windows.consumed + $5::bigint, $4::bigint + $5::bigint) ELSE $5::bigint END,
             window_start=excluded.window_start RETURNING consumed,window_start`,
          [tenantId, bucket, windowMs, limit, amount]
        );
        const row = result.rows[0]!;
        return {
          allowed: Number(row.consumed) <= limit,
          remaining: Math.max(0, limit - Number(row.consumed)),
          resetAtMs: Number(row.window_start) + windowMs
        };
      },
      async status(bucket, limit, windowMs): Promise<RateWindowStatus> {
        if (
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          !Number.isSafeInteger(windowMs) ||
          windowMs < 1
        )
          throw new Error('Quota limit and window must be positive integers');
        // Read-only: the row may not exist yet (never consumed) or belong to
        // an expired window (lazily reset on the next consume) — both read as
        // an empty, fully available window.
        const result = await pool.query<{ consumed: string; window_start: string | null }>(
          `SELECT consumed, window_start FROM quota_rate_windows
           WHERE tenant_id = $1 AND bucket = $2 AND window_ms = $3::bigint
             AND window_start + window_ms > (floor(extract(epoch from clock_timestamp()) * 1000))::bigint`,
          [tenantId, bucket, windowMs]
        );
        const row = result.rows[0];
        if (!row) {
          return {
            allowed: true,
            remaining: limit,
            resetAtMs: Date.now() + windowMs,
            consumed: 0
          };
        }
        const consumed = Number(row.consumed);
        return {
          allowed: consumed < limit,
          remaining: Math.max(0, limit - consumed),
          resetAtMs: Number(row.window_start) + windowMs,
          consumed
        };
      }
    })
  };
}
