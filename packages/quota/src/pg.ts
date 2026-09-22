import type { Pool } from 'pg';
import type { RateWindowFactory } from './index.js';

/** Atomic shared windows when the API and workers share PostgreSQL without Redis. */
export function createPgRateWindows(pool: Pool): RateWindowFactory {
  return {
    forTenant: (tenantId) => ({
      async consume(bucket, limit, windowMs) {
        if (
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          !Number.isSafeInteger(windowMs) ||
          windowMs < 1
        )
          throw new Error('Quota limit and window must be positive integers');
        const result = await pool.query<{ consumed: string; window_start: string }>(
          `INSERT INTO quota_rate_windows (tenant_id,bucket,window_ms,window_start,consumed)
           VALUES ($1,$2,$3::bigint,floor(extract(epoch from clock_timestamp()) * 1000 / $3::bigint)::bigint * $3::bigint,1)
           ON CONFLICT (tenant_id,bucket,window_ms) DO UPDATE SET
             consumed=CASE WHEN quota_rate_windows.window_start=excluded.window_start
               THEN LEAST(quota_rate_windows.consumed + 1, $4::bigint + 1) ELSE 1 END,
             window_start=excluded.window_start RETURNING consumed,window_start`,
          [tenantId, bucket, windowMs, limit]
        );
        const row = result.rows[0]!;
        return {
          allowed: Number(row.consumed) <= limit,
          remaining: Math.max(0, limit - Number(row.consumed)),
          resetAtMs: Number(row.window_start) + windowMs
        };
      }
    })
  };
}
