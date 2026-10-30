import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import { decimalToPicos, formatPicos } from './money.js';

const SCALE = 1_000_000_000_000n;
export class MonthlyBudgetError extends Error {
  constructor(
    readonly code: string,
    readonly httpStatus = 429
  ) {
    super(code);
  }
}
export function billingPeriod(at: Date, day: number) {
  if (!Number.isInteger(day) || day < 1 || day > 31 || !Number.isFinite(at.getTime()))
    throw new Error('Invalid billing period');
  const local = new Date(at.getTime() + 8 * 3_600_000);
  const boundary = (year: number, month: number) =>
    Date.UTC(year, month, Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate())) -
    8 * 3_600_000;
  let year = local.getUTCFullYear();
  let month = local.getUTCMonth();
  if (at.getTime() < boundary(year, month)) {
    month--;
    if (month < 0) {
      month = 11;
      year--;
    }
  }
  return {
    key: `${year}-${String(month + 1).padStart(2, '0')}`,
    start: new Date(boundary(year, month)).toISOString(),
    end: new Date(boundary(year, month + 1)).toISOString()
  };
}
interface Subject {
  type: 'tenant' | 'team' | 'user';
  id: string;
  tokens: bigint;
  cost: bigint;
}
interface BudgetRequest {
  tenantId: string;
  userId: string;
  requestId: string;
  currency: string;
  estimatedTokens: bigint;
  estimatedCost: string;
  pricingSnapshot?: Record<string, unknown>;
  modelCatalogId?: string;
}
const convert = (value: bigint, rate: bigint) => (value * rate + SCALE / 2n) / SCALE;

/** Persistent monthly reservation and settlement. Each tenant's check and
 * update serialize in PostgreSQL, so separate API processes cannot overdraw
 * the same user/team/tenant limit. Unknown provider usage stays reserved.
 */
export class MonthlyBudgetService {
  constructor(
    private readonly pool: Pool,
    private readonly now: () => Date = () => new Date()
  ) {}

  async isManaged(tenantId: string): Promise<boolean> {
    const result = await this.pool.query('SELECT 1 FROM tenant_quotas WHERE tenant_id=$1', [
      tenantId
    ]);
    if (result.rowCount) return true;
    const migrated = await this.pool.query(
      'SELECT 1 FROM identity_tenant_migration_map WHERE identity_tenant_id=$1',
      [tenantId]
    );
    if (migrated.rowCount) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
    return false;
  }

  async pricingForReceipt(
    tenantId: string,
    requestId: string,
    modelCatalogId: string | null
  ): Promise<Record<string, unknown> | null> {
    const row = (
      await this.pool.query(
        'SELECT pricing_snapshot,model_catalog_id FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2',
        [tenantId, requestId]
      )
    ).rows[0];
    if (!row) return null;
    if (row.model_catalog_id && row.model_catalog_id !== modelCatalogId)
      throw new MonthlyBudgetError('billing_receipt_identity_conflict', 409);
    return row.pricing_snapshot;
  }

  private async transaction<T>(
    tenantId: string,
    work: (client: PoolClient) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))", [
        tenantId
      ]);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  private async subjects(client: PoolClient, tenantId: string, userId: string) {
    const live = await client.query(
      `SELECT 1 FROM identity_users u JOIN identity_tenants t ON t.id=u.tenant_id
      WHERE u.id=$1 AND u.tenant_id=$2 AND u.status='active' AND t.status='active' FOR SHARE OF u,t`,
      [userId, tenantId]
    );
    if (!live.rowCount) throw new MonthlyBudgetError('billing_subject_unavailable', 403);
    const quota = (await client.query('SELECT * FROM tenant_quotas WHERE tenant_id=$1', [tenantId]))
      .rows[0];
    if (!quota) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
    const chain = (
      await client.query(
        `WITH RECURSIVE chain AS (
      SELECT t.*,0 AS depth,ARRAY[t.id] AS path FROM team_members m JOIN teams t ON t.id=m.team_id
        WHERE m.user_id=$1 AND m.is_primary AND t.tenant_id=$2 AND NOT t.deleted AND t.status='active'
      UNION ALL SELECT p.*,c.depth+1,c.path||p.id FROM teams p JOIN chain c ON p.id=c.parent_team_id
        WHERE p.tenant_id=$2 AND NOT p.deleted AND p.status='active' AND NOT p.id=ANY(c.path) AND c.depth<64
      ) SELECT * FROM chain ORDER BY depth,id`,
        [userId, tenantId]
      )
    ).rows;
    if (chain.some((row) => row.depth === 64 || row.path.includes(row.parent_team_id)))
      throw new MonthlyBudgetError('billing_team_hierarchy_invalid', 503);
    const positiveTokens = (rows: typeof chain, field: string, fallback: bigint) => {
      const found = rows.find((row) => BigInt(row[field]) > 0n);
      return found ? BigInt(found[field]) : fallback;
    };
    const positiveCost = (rows: typeof chain, field: string, fallback: bigint) => {
      const found = rows.find((row) => decimalToPicos(row[field]) > 0n);
      return found ? decimalToPicos(found[field]) : fallback;
    };
    const subjects: Subject[] = [
      {
        type: 'tenant',
        id: tenantId,
        tokens: BigInt(quota.monthly_token_limit),
        cost: decimalToPicos(quota.monthly_cost_limit)
      }
    ];
    const seen = new Set<string>();
    for (const team of chain) {
      if (seen.has(team.id)) continue;
      seen.add(team.id);
      // The leaf-to-root path is explicit; avoid borrowing a limit from a
      // sibling when legacy data contains more than one primary membership.
      const ancestors = [];
      let current = team;
      const visited = new Set<string>();
      while (current && !visited.has(current.id)) {
        visited.add(current.id);
        ancestors.push(current);
        current = chain.find((row) => row.id === current.parent_team_id);
      }
      subjects.push({
        type: 'team',
        id: team.id,
        tokens: positiveTokens(ancestors, 'monthly_token_limit', 0n),
        cost: positiveCost(ancestors, 'monthly_cost_limit', 0n)
      });
    }
    subjects.push({
      type: 'user',
      id: userId,
      tokens: positiveTokens(
        chain,
        'member_monthly_token_limit',
        BigInt(quota.member_monthly_token_limit)
      ),
      cost: positiveCost(
        chain,
        'member_monthly_cost_limit',
        decimalToPicos(quota.member_monthly_cost_limit)
      )
    });
    return {
      subjects,
      period: billingPeriod(this.now(), quota.billing_cycle_day),
      cycleDay: quota.billing_cycle_day as number
    };
  }

  /** Read only: a profile visit never creates ledger rows or consumes quota. */
  async userView(tenantId: string, userId: string, month?: string) {
    return this.transaction(tenantId, (client) =>
      this.userViewInTransaction(client, tenantId, userId, month)
    );
  }

  async userViewInTransaction(
    client: PoolClient,
    tenantId: string,
    userId: string,
    month?: string
  ) {
    if (month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      throw new MonthlyBudgetError('invalid_billing_month', 400);
    const { subjects, period: current, cycleDay } = await this.subjects(client, tenantId, userId);
    const period = month
      ? billingPeriod(
          new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0, 15, 59, 59)),
          cycleDay
        )
      : current;
    const defaults = subjects.find((subject) => subject.type === 'user')!;
    const row = (
      await client.query(
        "SELECT * FROM monthly_quotas WHERE tenant_id=$1 AND subject_type='user' AND subject_id=$2 AND month=$3",
        [tenantId, userId, period.key]
      )
    ).rows[0];
    const policy = (
      await client.query(
        "SELECT * FROM monthly_quota_policies WHERE tenant_id=$1 AND subject_type='user' AND subject_id=$2 AND status='active'",
        [tenantId, userId]
      )
    ).rows[0];
    const costLimit = policy
      ? decimalToPicos(policy.cost_limit)
      : row
        ? decimalToPicos(row.cost_limit)
        : defaults.cost;
    const usedCost = row ? decimalToPicos(row.used_cost) : 0n;
    const safeNumber = (amount: bigint) => {
      if (amount > BigInt(Number.MAX_SAFE_INTEGER))
        throw new MonthlyBudgetError('billing_display_overflow', 503);
      return Number(amount);
    };
    const cents = (amount: bigint) => safeNumber((amount + 5_000_000_000n) / 10_000_000_000n);
    const reservedCost = decimalToPicos(row?.reserved_cost ?? '0');
    const availableCost = costLimit - usedCost - reservedCost;
    const availableRounded = availableCost < 0n ? -cents(-availableCost) : cents(availableCost);
    // Display cents must add to the limit. Keep actual available precision and
    // allocate the rounding remainder to the displayed hold, never the ledger.
    const reservedCents =
      costLimit > 0n
        ? Math.max(0, cents(costLimit) - cents(usedCost) - availableRounded)
        : cents(reservedCost);
    return {
      tenantId,
      subjectType: 'user' as const,
      subjectId: userId,
      month: period.key,
      billingPeriod: { ...period, cycleDay },
      tokenLimit: safeNumber(
        policy ? BigInt(policy.token_limit) : row ? BigInt(row.token_limit) : defaults.tokens
      ),
      costLimitCents: cents(costLimit),
      usedTokens: safeNumber(BigInt(row?.used_tokens ?? 0)),
      usedCostCents: cents(usedCost),
      costLimit: formatPicos(costLimit),
      usedCost: formatPicos(usedCost),
      reservedTokens: row?.reserved_tokens ?? '0',
      reservedCost: row?.reserved_cost ?? '0.000000000000',
      reservedCostCents: reservedCents,
      availableCostCents:
        costLimit > 0n ? cents(costLimit) - cents(usedCost) - reservedCents : null,
      availableCost:
        costLimit > 0n
          ? formatPicos(costLimit - usedCost - decimalToPicos(row?.reserved_cost ?? '0'))
          : null
    };
  }

  /** Administration runs under the same tenant lock as reservations. Only
   * current limits change; usage, pending holds and historical months stay. */
  async refreshCurrentLimitsInTransaction(
    client: PoolClient,
    tenantId: string,
    refresh: { tenant: boolean; members: boolean }
  ): Promise<void> {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))", [
      tenantId
    ]);
    const quota = (await client.query('SELECT * FROM tenant_quotas WHERE tenant_id=$1', [tenantId]))
      .rows[0];
    if (!quota) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
    const month = billingPeriod(this.now(), quota.billing_cycle_day).key;
    const save = async (type: string, id: string, tokens: bigint, cost: bigint) => {
      await client.query(
        `INSERT INTO monthly_quotas(id,tenant_id,subject_type,subject_id,month,token_limit,cost_limit,used_tokens,used_cost,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,now(),now()) ON CONFLICT (tenant_id,subject_type,subject_id,month)
        DO UPDATE SET token_limit=EXCLUDED.token_limit,cost_limit=EXCLUDED.cost_limit,updated_at=now()`,
        [newEntityId(), tenantId, type, id, month, tokens.toString(), formatPicos(cost)]
      );
    };
    if (refresh.tenant)
      await save(
        'tenant',
        tenantId,
        BigInt(quota.monthly_token_limit),
        decimalToPicos(quota.monthly_cost_limit)
      );
    if (refresh.members) {
      const users = (
        await client.query("SELECT id FROM identity_users WHERE tenant_id=$1 AND status='active'", [
          tenantId
        ])
      ).rows;
      for (const user of users) {
        const defaults = (await this.subjects(client, tenantId, user.id)).subjects.find(
          (s) => s.type === 'user'
        )!;
        const policy = (
          await client.query(
            "SELECT * FROM monthly_quota_policies WHERE tenant_id=$1 AND subject_type='user' AND subject_id=$2 AND status='active'",
            [tenantId, user.id]
          )
        ).rows[0];
        const policyTokens = policy
          ? BigInt(policy.token_limit) + BigInt(policy.temporary_allowance_tokens)
          : 0n;
        const policyCost = policy
          ? decimalToPicos(policy.cost_limit) + decimalToPicos(policy.temporary_allowance_cost)
          : 0n;
        await save(
          'user',
          user.id,
          policyTokens > 0n ? policyTokens : defaults.tokens,
          policyCost > 0n ? policyCost : defaults.cost
        );
      }
    }
  }

  async reserve(input: BudgetRequest): Promise<{ id: string }> {
    if (input.estimatedTokens < 0n || !input.requestId)
      throw new MonthlyBudgetError('invalid_billing_estimate', 400);
    const originalAmount = decimalToPicos(input.estimatedCost);
    if (originalAmount < 0n) throw new MonthlyBudgetError('invalid_billing_estimate', 400);
    return this.transaction(input.tenantId, async (client) => {
      if (
        (
          await client.query(
            'SELECT 1 FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2',
            [input.tenantId, input.requestId]
          )
        ).rowCount
      )
        throw new MonthlyBudgetError('billing_request_already_reserved', 409);
      const { subjects, period } = await this.subjects(client, input.tenantId, input.userId);
      let rate = SCALE;
      if (input.currency !== 'CNY') {
        const quote = (
          await client.query(
            `SELECT rate FROM billing_currency_rates WHERE base_currency=$1 AND quote_currency='CNY'
          AND rate_date<=($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date ORDER BY rate_date DESC LIMIT 1`,
            [input.currency, this.now()]
          )
        ).rows[0];
        if (!quote) throw new MonthlyBudgetError('billing_exchange_rate_unavailable', 503);
        rate = decimalToPicos(quote.rate);
      }
      const estimatedCost = convert(originalAmount, rate);
      const id = newEntityId();
      await client.query(
        `INSERT INTO monthly_quota_reservations(id,tenant_id,user_id,request_id,state,currency,exchange_rate,estimated_tokens,estimated_cost,pricing_snapshot,model_catalog_id)
        VALUES ($1,$2,$3,$4,'reserved',$5,$6,$7,$8,$9,$10)`,
        [
          id,
          input.tenantId,
          input.userId,
          input.requestId,
          input.currency,
          formatPicos(rate),
          input.estimatedTokens.toString(),
          formatPicos(estimatedCost),
          input.pricingSnapshot ? JSON.stringify(input.pricingSnapshot) : null,
          input.modelCatalogId ?? null
        ]
      );
      for (const subject of subjects.sort((a, b) =>
        `${a.type}/${a.id}`.localeCompare(`${b.type}/${b.id}`)
      )) {
        const policy = (
          await client.query(
            'SELECT * FROM monthly_quota_policies WHERE tenant_id=$1 AND subject_type=$2 AND subject_id=$3',
            [input.tenantId, subject.type, subject.id]
          )
        ).rows[0];
        if (policy?.status === 'active') {
          if (BigInt(policy.token_limit) > 0n)
            subject.tokens = BigInt(policy.token_limit) + BigInt(policy.temporary_allowance_tokens);
          if (decimalToPicos(policy.cost_limit) > 0n)
            subject.cost =
              decimalToPicos(policy.cost_limit) + decimalToPicos(policy.temporary_allowance_cost);
        }
        await client.query(
          `INSERT INTO monthly_quotas(id,tenant_id,subject_type,subject_id,month,token_limit,cost_limit,used_tokens,used_cost,created_at,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,now(),now()) ON CONFLICT (tenant_id,subject_type,subject_id,month) DO NOTHING`,
          [
            newEntityId(),
            input.tenantId,
            subject.type,
            subject.id,
            period.key,
            subject.tokens.toString(),
            formatPicos(subject.cost)
          ]
        );
        const row = (
          await client.query(
            'SELECT * FROM monthly_quotas WHERE tenant_id=$1 AND subject_type=$2 AND subject_id=$3 AND month=$4 FOR UPDATE',
            [input.tenantId, subject.type, subject.id, period.key]
          )
        ).rows[0];
        if (!(policy?.status === 'active' && policy.overage_policy === 'notify')) {
          if (
            (BigInt(row.token_limit) > 0n &&
              BigInt(row.used_tokens) + BigInt(row.reserved_tokens) + input.estimatedTokens >
                BigInt(row.token_limit)) ||
            (decimalToPicos(row.cost_limit) > 0n &&
              decimalToPicos(row.used_cost) + decimalToPicos(row.reserved_cost) + estimatedCost >
                decimalToPicos(row.cost_limit))
          ) {
            throw new MonthlyBudgetError('monthly_quota_exceeded');
          }
        }
        await client.query(
          'UPDATE monthly_quotas SET reserved_tokens=reserved_tokens+$2,reserved_cost=reserved_cost+$3,updated_at=now() WHERE id=$1',
          [row.id, input.estimatedTokens.toString(), formatPicos(estimatedCost)]
        );
        await client.query('INSERT INTO monthly_quota_reservation_subjects VALUES ($1,$2)', [
          id,
          row.id
        ]);
      }
      return { id };
    });
  }

  /** null means consumption is unknown, not free. A later durable receipt can
   * settle the held reservation after a process restart. Repeats are no-ops.
   */
  async settle(
    tenantId: string,
    id: string,
    actual: { tokens: bigint; cost: string } | null
  ): Promise<void> {
    await this.transaction(tenantId, (client) =>
      this.settleInTransaction(client, tenantId, id, actual)
    );
  }

  /** The caller owns BEGIN/COMMIT. The ledger and the quota receipt must be
   * committed together, including when a durable outbox replays a receipt. */
  async settleInTransaction(
    client: PoolClient,
    tenantId: string,
    id: string,
    actual: { tokens: bigint; cost: string } | null
  ): Promise<void> {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))", [
      tenantId
    ]);
    const row = (
      await client.query(
        'SELECT * FROM monthly_quota_reservations WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
        [tenantId, id]
      )
    ).rows[0];
    if (!row) throw new MonthlyBudgetError('billing_reservation_missing', 404);
    if (row.state === 'released') throw new MonthlyBudgetError('billing_reservation_released', 409);
    if (!actual) {
      if (row.state === 'settled') return;
      await client.query(
        "UPDATE monthly_quota_reservations SET state='uncertain',updated_at=now() WHERE id=$1",
        [id]
      );
      return;
    }
    const cost = decimalToPicos(actual.cost);
    if (cost < 0n || actual.tokens < 0n)
      throw new MonthlyBudgetError('invalid_billing_receipt', 400);
    const yuan = convert(cost, decimalToPicos(row.exchange_rate));
    if (row.state === 'settled') {
      if (BigInt(row.actual_tokens) !== actual.tokens || decimalToPicos(row.actual_cost) !== yuan)
        throw new MonthlyBudgetError('billing_receipt_conflict', 409);
      return;
    }
    // Administrative incident waivers retain the supplier receipt, but a late
    // receipt must not debit the user's quotas again after holds were released.
    const exempt = Boolean(
      (
        await client.query(
          `SELECT coalesce(legacy_quota_exempt,false) AS exempt FROM usage_events
         WHERE tenant_id=$1 AND request_id=$2`,
          [tenantId, row.request_id]
        )
      ).rows[0]?.exempt
    );
    await client.query(
      `UPDATE monthly_quotas q SET reserved_tokens=q.reserved_tokens-$2,reserved_cost=q.reserved_cost-$3,
        used_tokens=q.used_tokens+$4,used_cost=q.used_cost+$5,updated_at=now()
        FROM monthly_quota_reservation_subjects s WHERE s.reservation_id=$1 AND q.id=s.quota_id`,
      [
        id,
        row.estimated_tokens,
        row.estimated_cost,
        exempt ? '0' : actual.tokens.toString(),
        exempt ? '0' : formatPicos(yuan)
      ]
    );
    await client.query(
      "UPDATE monthly_quota_reservations SET state='settled',actual_tokens=$2,actual_cost=$3,updated_at=now() WHERE id=$1",
      [id, actual.tokens.toString(), formatPicos(yuan)]
    );
  }

  async settleReceiptInTransaction(
    client: PoolClient,
    input: {
      tenantId: string;
      requestId: string;
      userId: string | null;
      currency: string | null;
      tokens: bigint;
      cost: string | null;
    }
  ): Promise<void> {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))", [
      input.tenantId
    ]);
    const reservation = (
      await client.query(
        'SELECT id,user_id,currency FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE',
        [input.tenantId, input.requestId]
      )
    ).rows[0];
    // Existing unreserved development traffic and imported history have no
    // live reservation. Admission is responsible for requiring one in production.
    if (!reservation) return;
    if (
      reservation.user_id !== input.userId ||
      (input.cost !== null && reservation.currency !== input.currency)
    )
      throw new MonthlyBudgetError('billing_receipt_identity_conflict', 409);
    await this.settleInTransaction(
      client,
      input.tenantId,
      reservation.id,
      input.cost === null ? null : { tokens: input.tokens, cost: input.cost }
    );
  }

  /** Only for a request known not to have reached the provider. Transport
   * ambiguity must use settle(null), which retains the durable hold. */
  async releaseBeforeDispatch(tenantId: string, id: string): Promise<void> {
    await this.transaction(tenantId, async (client) => {
      const row = (
        await client.query(
          'SELECT * FROM monthly_quota_reservations WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
          [tenantId, id]
        )
      ).rows[0];
      if (!row) throw new MonthlyBudgetError('billing_reservation_missing', 404);
      if (row.state === 'released') return;
      if (row.state !== 'reserved')
        throw new MonthlyBudgetError('billing_reservation_not_releasable', 409);
      await client.query(
        `UPDATE monthly_quotas q SET reserved_tokens=q.reserved_tokens-$2,reserved_cost=q.reserved_cost-$3,updated_at=now()
        FROM monthly_quota_reservation_subjects s WHERE s.reservation_id=$1 AND q.id=s.quota_id`,
        [id, row.estimated_tokens, row.estimated_cost]
      );
      await client.query(
        "UPDATE monthly_quota_reservations SET state='released',updated_at=now() WHERE id=$1",
        [id]
      );
    });
  }
}
