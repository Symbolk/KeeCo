import type { Pool } from 'pg';

export interface BudgetReservation {
  id: string;
  tenantId: string;
  bucket: string;
  limit: number;
  amount: number;
  /** null retains charges for the lifetime of the owning task. */
  windowMs: number | null;
  /** Shared usage/trace request identity; each reservation still has its own ID. */
  requestId?: string;
}
export interface PendingBudgetReservation {
  id: string;
  tenantId: string;
  bucket: string;
  amount: number;
  requestId: string | null;
}
/** Maintenance requires proof that the upstream attempt has ended. */
export interface BudgetReservationMaintenance {
  pending(limit?: number): Promise<PendingBudgetReservation[]>;
  /**
   * Exact-identity lookup: the UNSETTLED reservation under `id`, or `null`
   * when it is absent, unknown or already settled. `pending()` is a bounded
   * LISTING (no cursor), so a caller asking "is this reference funded?"
   * must ask here instead of paging a stateless query — re-calling
   * `pending(limit)` can only ever observe the same first page.
   */
  findPending(id: string): Promise<PendingBudgetReservation | null>;
  confirmEnded(id: string): Promise<void>;
  collectExpired(limit?: number): Promise<number>;
}
export interface BudgetReservationStore {
  reserve(input: BudgetReservation): Promise<boolean>;
  /** Unknown actual usage conservatively charges the full reservation. */
  settle(id: string, actual: number | null): Promise<void>;
  /** Read-only snapshot. Pending holds are not receipts of actual consumption. */
  usage?(tenantId: string, bucket: string): Promise<BudgetUsage>;
}
export interface BudgetUsage {
  /** Settled ledger charges, including conservatively confirmed reservations. */
  charged: number;
  /** Unsettled holds; neither proof of actual spend nor automatically releasable. */
  reserved: number;
}
export function budgetUsage(charged: number, reserved: number): BudgetUsage {
  if (
    ![charged, reserved, charged + reserved].every(
      (value) => Number.isSafeInteger(value) && value >= 0
    )
  )
    throw new Error('invalid_budget_usage');
  return { charged, reserved };
}
export function validateReservation(input: BudgetReservation) {
  if (
    ![input.limit, input.amount].every((n) => Number.isSafeInteger(n) && n > 0) ||
    (input.windowMs !== null && (!Number.isSafeInteger(input.windowMs) || input.windowMs <= 0))
  )
    throw new Error('invalid_budget_reservation');
}

export class MemoryBudgetReservations
  implements BudgetReservationStore, BudgetReservationMaintenance
{
  private readonly rows = new Map<
    string,
    BudgetReservation & { expiresAt: number | null; actual: number | null; settled: boolean }
  >();
  constructor(private readonly now: () => number = Date.now) {}
  async usage(tenantId: string, bucket: string): Promise<BudgetUsage> {
    let charged = 0,
      reserved = 0;
    const now = this.now();
    for (const row of this.rows.values()) {
      if (row.tenantId !== tenantId || row.bucket !== bucket) continue;
      if (row.settled) {
        if (row.expiresAt === null || row.expiresAt > now) charged += row.actual ?? row.amount;
      } else reserved += row.amount;
    }
    return budgetUsage(charged, reserved);
  }
  async reserve(input: BudgetReservation): Promise<boolean> {
    validateReservation(input);
    const now = this.now();
    // An unconfirmed call may still be running upstream. Time alone is not a
    // release receipt; crash recovery must settle it conservatively.
    for (const [id, row] of this.rows)
      if (row.settled && row.expiresAt !== null && row.expiresAt <= now) this.rows.delete(id);
    const previous = this.rows.get(input.id);
    if (previous) {
      if (
        previous.tenantId !== input.tenantId ||
        previous.bucket !== input.bucket ||
        previous.amount !== input.amount ||
        previous.windowMs !== input.windowMs ||
        (previous.requestId ?? null) !== (input.requestId ?? null)
      )
        throw new Error('budget_reservation_conflict');
      return true;
    }
    const used = [...this.rows.values()]
      .filter((row) => row.tenantId === input.tenantId && row.bucket === input.bucket)
      .reduce((sum, row) => sum + (row.actual ?? row.amount), 0);
    if (used + input.amount > input.limit) return false;
    this.rows.set(input.id, {
      ...input,
      actual: null,
      settled: false,
      expiresAt: input.windowMs === null ? null : now + 15 * 60_000 + input.windowMs
    });
    return true;
  }
  async settle(id: string, actual: number | null) {
    const row = this.rows.get(id);
    if (!row) throw new Error('budget_reservation_missing');
    if (actual !== null && (!Number.isSafeInteger(actual) || actual < 0))
      throw new Error('invalid_budget_settlement');
    // A missing receipt is not evidence that remote work ended.
    if (actual === null && !row.settled) return;
    if (row.settled) {
      if (row.actual !== actual) throw new Error('budget_settlement_conflict');
      return;
    }
    row.actual = actual;
    row.settled = true;
    row.expiresAt = row.windowMs === null ? null : this.now() + row.windowMs;
  }
  async pending(limit = 100): Promise<PendingBudgetReservation[]> {
    return [...this.rows.values()]
      .filter((row) => !row.settled)
      .slice(0, maintenanceLimit(limit))
      .map((row) => ({
        id: row.id,
        tenantId: row.tenantId,
        bucket: row.bucket,
        amount: row.amount,
        requestId: row.requestId ?? null
      }));
  }
  async findPending(id: string): Promise<PendingBudgetReservation | null> {
    const row = this.rows.get(id);
    if (!row || row.settled) return null;
    return {
      id: row.id,
      tenantId: row.tenantId,
      bucket: row.bucket,
      amount: row.amount,
      requestId: row.requestId ?? null
    };
  }
  async confirmEnded(id: string) {
    const row = this.rows.get(id);
    if (!row) throw new Error('budget_reservation_missing');
    await this.settle(id, row.amount);
  }
  async collectExpired(limit = 100) {
    let deleted = 0;
    for (const [id, row] of this.rows) {
      if (deleted >= maintenanceLimit(limit)) break;
      if (row.settled && row.expiresAt !== null && row.expiresAt <= this.now()) {
        this.rows.delete(id);
        deleted++;
      }
    }
    return deleted;
  }
}

export function maintenanceLimit(limit: number) {
  return Math.min(1000, Math.max(1, Math.floor(limit) || 100));
}

export class PgBudgetReservations implements BudgetReservationStore, BudgetReservationMaintenance {
  constructor(private readonly pool: Pool) {}
  async usage(tenantId: string, bucket: string): Promise<BudgetUsage> {
    const result = await this.pool.query(
      `SELECT COALESCE(sum(CASE WHEN settled THEN COALESCE(actual,amount) ELSE 0 END),0)::text AS charged,
        COALESCE(sum(CASE WHEN NOT settled THEN amount ELSE 0 END),0)::text AS reserved
       FROM resource_budget_reservations WHERE tenant_id=$1 AND bucket=$2
         AND (NOT settled OR expires_at IS NULL OR expires_at>clock_timestamp())`,
      [tenantId, bucket]
    );
    return budgetUsage(Number(result.rows[0].charged), Number(result.rows[0].reserved));
  }
  async reserve(input: BudgetReservation): Promise<boolean> {
    validateReservation(input);
    await this.collectExpired(100);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended(current_schema() || $1,0))',
        [JSON.stringify(['budget', input.tenantId, input.bucket])]
      );
      const result = await client.query(
        `INSERT INTO resource_budget_reservations
        (id,tenant_id,bucket,amount,window_ms,expires_at,request_id)
        SELECT $1,$2,$3,$4::bigint,$5::bigint,clock_timestamp()+($5::bigint+900000)*interval '1 millisecond',$7
        WHERE $4::bigint + COALESCE((SELECT sum(COALESCE(actual,amount)) FROM resource_budget_reservations
          WHERE tenant_id=$2 AND bucket=$3 AND (NOT settled OR expires_at IS NULL OR expires_at>clock_timestamp())),0) <= $6::bigint ON CONFLICT(id) DO NOTHING RETURNING id`,
        [
          input.id,
          input.tenantId,
          input.bucket,
          input.amount,
          input.windowMs,
          input.limit,
          input.requestId ?? null
        ]
      );
      let reserved = result.rowCount === 1;
      if (!reserved) {
        const existing = await client.query(
          'SELECT tenant_id,bucket,amount::text,window_ms::text,request_id FROM resource_budget_reservations WHERE id=$1',
          [input.id]
        );
        const row = existing.rows[0];
        if (row) {
          if (
            row.tenant_id !== input.tenantId ||
            row.bucket !== input.bucket ||
            Number(row.amount) !== input.amount ||
            (row.window_ms === null ? null : Number(row.window_ms)) !== input.windowMs ||
            row.request_id !== (input.requestId ?? null)
          )
            throw new Error('budget_reservation_conflict');
          reserved = true;
        }
      }
      await client.query('COMMIT');
      return reserved;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async settle(id: string, actual: number | null): Promise<void> {
    if (actual !== null && (!Number.isSafeInteger(actual) || actual < 0))
      throw new Error('invalid_budget_settlement');
    if (actual === null) {
      const row = await this.pool.query(
        'SELECT id FROM resource_budget_reservations WHERE id=$1 AND NOT settled',
        [id]
      );
      if (row.rowCount !== 1) throw new Error('budget_settlement_missing_or_conflicting');
      return;
    }
    const result = await this.pool.query(
      `UPDATE resource_budget_reservations SET actual=$2, settled=true,
      expires_at=CASE WHEN settled THEN expires_at ELSE clock_timestamp()+window_ms*interval '1 millisecond' END
      WHERE id=$1 AND (NOT settled OR actual IS NOT DISTINCT FROM $2) RETURNING id`,
      [id, actual]
    );
    if (result.rowCount !== 1) throw new Error('budget_settlement_missing_or_conflicting');
  }
  async pending(limit = 100): Promise<PendingBudgetReservation[]> {
    const result = await this.pool.query(
      `SELECT id,tenant_id AS "tenantId",bucket,amount::text,request_id AS "requestId"
      FROM resource_budget_reservations WHERE NOT settled ORDER BY expires_at,id LIMIT $1`,
      [maintenanceLimit(limit)]
    );
    return result.rows.map((row) => ({ ...row, amount: Number(row.amount) }));
  }
  async findPending(id: string): Promise<PendingBudgetReservation | null> {
    const result = await this.pool.query(
      `SELECT id,tenant_id AS "tenantId",bucket,amount::text,request_id AS "requestId"
      FROM resource_budget_reservations WHERE id=$1 AND NOT settled`,
      [id]
    );
    const row = result.rows[0];
    return row ? { ...row, amount: Number(row.amount) } : null;
  }
  async confirmEnded(id: string) {
    const result = await this.pool.query(
      `UPDATE resource_budget_reservations SET actual=amount,settled=true,
      expires_at=CASE WHEN settled THEN expires_at ELSE clock_timestamp()+window_ms*interval '1 millisecond' END
      WHERE id=$1 AND (NOT settled OR actual=amount) RETURNING id`,
      [id]
    );
    if (result.rowCount !== 1) throw new Error('budget_settlement_missing_or_conflicting');
  }
  async collectExpired(limit = 100) {
    const result = await this.pool.query(
      `DELETE FROM resource_budget_reservations WHERE id IN
      (SELECT id FROM resource_budget_reservations WHERE settled AND expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT $1 FOR UPDATE SKIP LOCKED)`,
      [maintenanceLimit(limit)]
    );
    return result.rowCount ?? 0;
  }
}
