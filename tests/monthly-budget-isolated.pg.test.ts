import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { billingPeriod, MonthlyBudgetService } from '../packages/usage/src/monthly-budget.js';
import {
  PgUsageStore,
  PgUsageOutboxStore,
  UsageMeter,
  ResilientUsageStore,
  UsageOutboxFlusher
} from '@keeco/usage';

describe('monthly billing calendar', () => {
  it('clamps the 31st to month end in Shanghai and handles year rollover', () => {
    expect(billingPeriod(new Date('2026-02-27T16:00:00Z'), 31)).toEqual({
      key: '2026-02',
      start: '2026-02-27T16:00:00.000Z',
      end: '2026-03-30T16:00:00.000Z'
    });
    expect(billingPeriod(new Date('2026-02-27T15:59:59Z'), 31).key).toBe('2026-01');
    expect(billingPeriod(new Date('2026-01-01T00:00:00Z'), 15).key).toBe('2025-12');
    expect(() => billingPeriod(new Date(), 0)).toThrow();
  });
});

const run = existsSync('.local/test-database.yaml') ? describe : describe.skip;
run('monthly ledger in disposable schemas', () => {
  let pool: Pool;
  let schema: string;
  let tenant: string;
  let user: string;
  let team: string;
  const now = () => new Date('2026-10-11T00:00:00Z');
  beforeEach(async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw Error('Test database required');
    schema = `budget_${randomBytes(8).toString('hex')}`;
    pool = createPool({ ...config.database, schema }, () => {});
    await migrate(pool, resolve('migrations'), schema);
    tenant = newEntityId();
    user = newEntityId();
    team = newEntityId();
    await pool.query(
      "INSERT INTO identity_tenants(id,name,kind) VALUES ($1,'Budget','organization')",
      [tenant]
    );
    await pool.query(
      `INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at)
      VALUES ($1,$2,'budget@example.test','Budget','active','[]','!',now(),now())`,
      [user, tenant]
    );
    await pool.query(
      `INSERT INTO tenant_quotas(tenant_id,monthly_token_limit,monthly_cost_limit,member_monthly_token_limit,member_monthly_cost_limit)
      VALUES ($1,100,10,100,10)`,
      [tenant]
    );
    await pool.query(
      "INSERT INTO teams(id,tenant_id,name,created_by,monthly_token_limit,monthly_cost_limit) VALUES ($1,$2,'Team',$3,100,10)",
      [team, tenant, user]
    );
    await pool.query(
      'INSERT INTO team_members(team_id,user_id,added_by,is_primary) VALUES ($1,$2,$2,true)',
      [team, user]
    );
  });
  afterEach(async () => {
    if (pool) {
      try {
        await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        await pool.end();
      }
    }
  });
  const input = (
    tenantId: string,
    userId: string,
    requestId: string,
    estimatedTokens = 60n,
    estimatedCost = '0.000000123456'
  ) => ({ tenantId, userId, requestId, estimatedTokens, estimatedCost, currency: 'CNY' });

  it.each([
    ['2026-10-11T11:59:59+08:00', '2026-10-11T12:01:00+08:00', '0.000034000000'],
    ['2026-10-11T13:59:59+08:00', '2026-10-11T14:01:00+08:00', '0.000017000000']
  ])(
    'persists %s admission price across a boundary and process restart',
    async (start, finish, expected) => {
      const pricing = {
        currency: 'CNY',
        inputPer1k: '0.001',
        outputPer1k: '0.004',
        timeOfDayPricing: {
          version: 1,
          timeZone: 'Asia/Shanghai',
          bands: [
            { start: '09:00', end: '12:00', prices: { inputPer1k: '0.002', outputPer1k: '0.008' } },
            { start: '14:00', end: '18:00', prices: { inputPer1k: '0.002', outputPer1k: '0.008' } }
          ]
        }
      };
      const modelId = newEntityId(),
        requestId = newEntityId();
      const meter = new UsageMeter(
        new PgUsageStore(pool),
        null,
        new MonthlyBudgetService(pool, now),
        () => new Date(start)
      );
      await meter.reserve({
        tenantId: tenant,
        subjectUserId: user,
        requestId,
        modelCatalogId: modelId,
        pricing,
        estimatedTokens: 10
      });
      const snapshot = (await pool.query('SELECT pricing_snapshot FROM monthly_quota_reservations'))
        .rows[0].pricing_snapshot;
      expect(snapshot.timeOfDayPricing).toBeUndefined();
      expect(snapshot.pricingResolvedAt).toBe(new Date(start).toISOString());
      const restarted = new UsageMeter(
        new PgUsageStore(pool),
        {
          pricingFor: async () => {
            throw Error('Must use persisted admission price');
          }
        },
        new MonthlyBudgetService(pool, now),
        () => new Date(finish)
      );
      const receipt = {
        id: newEntityId(),
        tenantId: tenant,
        subjectUserId: user,
        requestId,
        modelCatalogId: modelId,
        modelId: 'scheduled',
        protocol: 'openai.chat',
        status: 'succeeded' as const,
        usage: { promptTokens: 5, completionTokens: 3, totalTokens: 8 }
      };
      await restarted.record(receipt);
      expect((await pool.query('SELECT cost_decimal FROM usage_events')).rows[0].cost_decimal).toBe(
        expected
      );
      expect(await restarted.record({ ...receipt, id: newEntityId() })).toMatchObject({
        outcome: 'duplicate'
      });
      expect(
        (await pool.query('SELECT used_cost,reserved_tokens FROM monthly_quotas')).rows
      ).toEqual(Array.from({ length: 3 }, () => ({ used_cost: expected, reserved_tokens: '0' })));
    }
  );

  it('commits the receipt and monthly charge together, replays failures after restart, and pins prices', async () => {
    const ledger = new PgUsageStore(pool);
    const monthly = new MonthlyBudgetService(pool, now);
    const outbox = new PgUsageOutboxStore(pool);
    const meter = new UsageMeter(
      new ResilientUsageStore(ledger, outbox),
      {
        pricingFor: async () => ({ currency: 'CNY', inputPer1k: '100', outputPer1k: '200' })
      },
      monthly
    );
    const modelId = newEntityId();
    await meter.reserve({
      tenantId: tenant,
      subjectUserId: user,
      requestId: 'atomic',
      modelCatalogId: modelId,
      pricing: { currency: 'CNY', inputPer1k: '0.01', outputPer1k: '0.02' },
      estimatedTokens: 10
    });
    const receipt = {
      id: newEntityId(),
      tenantId: tenant,
      subjectUserId: user,
      requestId: 'atomic',
      modelCatalogId: modelId,
      modelId: 'atomic-model',
      protocol: 'openai.responses',
      status: 'succeeded' as const,
      usage: { promptTokens: 5, completionTokens: 3, totalTokens: 8 }
    };
    await meter.record({
      ...receipt,
      errorCode: 'usage_unavailable',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
    });
    expect((await pool.query('SELECT state FROM monthly_quota_reservations')).rows[0].state).toBe(
      'uncertain'
    );
    await pool.query(`CREATE FUNCTION reject_charge() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.used_tokens>0 THEN RAISE EXCEPTION 'simulated settlement failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_charge BEFORE UPDATE ON monthly_quotas FOR EACH ROW EXECUTE FUNCTION reject_charge()`);
    await meter.record(receipt);
    expect(await outbox.pendingCount()).toBe(1);
    expect(
      (await pool.query('SELECT cost_decimal FROM usage_events')).rows[0].cost_decimal
    ).toBeNull();
    expect(
      (await pool.query('SELECT used_tokens,reserved_tokens FROM monthly_quotas')).rows
    ).toEqual(Array.from({ length: 3 }, () => ({ used_tokens: '0', reserved_tokens: '10' })));
    await pool.query('DROP TRIGGER reject_charge ON monthly_quotas');
    const replay = new UsageOutboxFlusher(outbox, new PgUsageStore(pool));
    expect(await replay.flushOnce()).toBe(1);
    expect(await outbox.pendingCount()).toBe(0);
    expect((await pool.query('SELECT id,cost_decimal FROM usage_events')).rows).toEqual([
      { id: receipt.id, cost_decimal: '0.000110000000' }
    ]);
    expect(
      (await pool.query('SELECT used_tokens,used_cost,reserved_tokens FROM monthly_quotas')).rows
    ).toEqual(
      Array.from({ length: 3 }, () => ({
        used_tokens: '8',
        used_cost: '0.000110000000',
        reserved_tokens: '0'
      }))
    );
    expect(await meter.record({ ...receipt, id: newEntityId() })).toMatchObject({
      outcome: 'duplicate'
    });
    await expect(
      ledger.record({ ...receipt, costDecimal: '0.001', currency: 'CNY' })
    ).rejects.toMatchObject({ code: 'billing_receipt_conflict' });
    expect((await pool.query('SELECT count(*)::int n FROM usage_events')).rows[0].n).toBe(1);
    await replay.close();
  });

  it('serializes independent services, holds all subjects, and settles exactly once after restart', async () => {
    const results = await Promise.allSettled([
      new MonthlyBudgetService(pool, now).reserve(input(tenant, user, 'one')),
      new MonthlyBudgetService(pool, now).reserve(input(tenant, user, 'two'))
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((row) => row.status === 'rejected')).toMatchObject({
      reason: { code: 'monthly_quota_exceeded' }
    });
    expect(
      (await pool.query('SELECT reserved_tokens,reserved_cost FROM monthly_quotas')).rows
    ).toEqual(
      Array.from({ length: 3 }, () => ({ reserved_tokens: '60', reserved_cost: '0.000000123456' }))
    );
    const reservation = results.find((row) => row.status === 'fulfilled');
    if (reservation?.status !== 'fulfilled') throw Error('Reservation missing');
    const service = new MonthlyBudgetService(pool, now);
    await service.settle(tenant, reservation.value.id, { tokens: 50n, cost: '0.000000111111' });
    await service.settle(tenant, reservation.value.id, { tokens: 50n, cost: '0.000000111111' });
    await service.settle(tenant, reservation.value.id, null);
    expect(
      (
        await pool.query(
          'SELECT used_tokens,used_cost,reserved_tokens,reserved_cost FROM monthly_quotas'
        )
      ).rows
    ).toEqual(
      Array.from({ length: 3 }, () => ({
        used_tokens: '50',
        used_cost: '0.000000111111',
        reserved_tokens: '0',
        reserved_cost: '0.000000000000'
      }))
    );
    await expect(
      service.settle(tenant, reservation.value.id, { tokens: 51n, cost: '0.000000111111' })
    ).rejects.toMatchObject({ code: 'billing_receipt_conflict' });
    expect(
      (await pool.query('SELECT count(*)::int n FROM monthly_quota_reservations')).rows[0].n
    ).toBe(1);
  });

  it('rolls back earlier subject holds when the final user limit rejects', async () => {
    await pool.query('UPDATE tenant_quotas SET member_monthly_token_limit=1 WHERE tenant_id=$1', [
      tenant
    ]);
    await expect(
      new MonthlyBudgetService(pool, now).reserve(input(tenant, user, 'rejected'))
    ).rejects.toMatchObject({ code: 'monthly_quota_exceeded' });
    expect((await pool.query('SELECT count(*)::int n FROM monthly_quotas')).rows[0].n).toBe(0);
    expect(
      (await pool.query('SELECT count(*)::int n FROM monthly_quota_reservations')).rows[0].n
    ).toBe(0);
  });

  it('retains an uncertain charge, rejects cross-tenant settlement, and releases only undispatched work', async () => {
    const service = new MonthlyBudgetService(pool, now);
    const first = await service.reserve(input(tenant, user, 'uncertain'));
    await service.settle(tenant, first.id, null);
    await expect(service.releaseBeforeDispatch(tenant, first.id)).rejects.toMatchObject({
      code: 'billing_reservation_not_releasable'
    });
    await expect(
      service.settle(newEntityId(), first.id, { tokens: 1n, cost: '0' })
    ).rejects.toMatchObject({ code: 'billing_reservation_missing' });
    await expect(service.reserve(input(tenant, user, 'uncertain'))).rejects.toMatchObject({
      code: 'billing_request_already_reserved'
    });
    await service.settle(tenant, first.id, { tokens: 1n, cost: '0' });
    const second = await service.reserve(input(tenant, user, 'never-dispatched'));
    await service.releaseBeforeDispatch(tenant, second.id);
    await service.releaseBeforeDispatch(tenant, second.id);
    expect(
      (await pool.query('SELECT reserved_tokens,used_tokens FROM monthly_quotas')).rows
    ).toEqual(Array.from({ length: 3 }, () => ({ reserved_tokens: '0', used_tokens: '1' })));
  });

  it('pins the historical FX rate across settlement and rejects unknown currencies', async () => {
    await pool.query(
      "INSERT INTO billing_currency_rates VALUES ('USD','CNY','2026-10-01',7.1,'test'),('USD','CNY','2026-11-01',99,'future')"
    );
    const service = new MonthlyBudgetService(pool, now);
    const r = await service.reserve({ ...input(tenant, user, 'usd', 1n, '0.1'), currency: 'USD' });
    await pool.query("UPDATE billing_currency_rates SET rate=8 WHERE rate_date='2026-10-01'");
    await service.settle(tenant, r.id, { tokens: 1n, cost: '0.01' });
    expect(
      (await pool.query('SELECT used_cost FROM monthly_quotas')).rows.every(
        (row) => row.used_cost === '0.071000000000'
      )
    ).toBe(true);
    await expect(
      service.reserve({ ...input(tenant, user, 'unknown'), currency: 'XYZ' })
    ).rejects.toMatchObject({ code: 'billing_exchange_rate_unavailable' });
  });

  it('keeps old management cents and authoritative decimal limits consistent', async () => {
    await pool.query(
      'UPDATE tenant_quotas SET monthly_cost_limit=1.234567890123 WHERE tenant_id=$1',
      [tenant]
    );
    await pool.query('UPDATE tenant_quotas SET max_users=max_users+1 WHERE tenant_id=$1', [tenant]);
    expect(
      (
        await pool.query(
          'SELECT monthly_cost_limit,monthly_cost_limit_cents FROM tenant_quotas WHERE tenant_id=$1',
          [tenant]
        )
      ).rows[0]
    ).toEqual({ monthly_cost_limit: '1.234567890123', monthly_cost_limit_cents: '123' });
    await pool.query('UPDATE tenant_quotas SET monthly_cost_limit_cents=456 WHERE tenant_id=$1', [
      tenant
    ]);
    expect(
      (
        await pool.query('SELECT monthly_cost_limit FROM tenant_quotas WHERE tenant_id=$1', [
          tenant
        ])
      ).rows[0].monthly_cost_limit
    ).toBe('4.560000000000');
    const other = newEntityId();
    await pool.query("INSERT INTO identity_tenants(id,name) VALUES ($1,'Default')", [other]);
    await pool.query('INSERT INTO tenant_quotas(tenant_id) VALUES ($1)', [other]);
    expect(
      (await pool.query('SELECT monthly_cost_limit FROM tenant_quotas WHERE tenant_id=$1', [other]))
        .rows[0].monthly_cost_limit
    ).toBe('10000.000000000000');
  });

  it('does not let a disabled notify policy bypass a current monthly limit', async () => {
    await pool.query(
      `INSERT INTO monthly_quota_policies VALUES ($1,$2,'user',$3,1,1,ARRAY[80],'notify',0,0,'disabled',NULL,now(),now())`,
      [newEntityId(), tenant, user]
    );
    await pool.query('UPDATE tenant_quotas SET member_monthly_token_limit=1 WHERE tenant_id=$1', [
      tenant
    ]);
    await expect(
      new MonthlyBudgetService(pool, now).reserve(input(tenant, user, 'disabled-notify'))
    ).rejects.toMatchObject({ code: 'monthly_quota_exceeded' });
  });

  it('rejects a corrupt primary-team cycle and does not grant inactive users billing access', async () => {
    const parent = newEntityId();
    await pool.query(
      "INSERT INTO teams(id,tenant_id,name,created_by,parent_team_id) VALUES ($1,$2,'Parent',$3,$4)",
      [parent, tenant, user, team]
    );
    await pool.query('UPDATE teams SET parent_team_id=$1 WHERE id=$2', [parent, team]);
    const service = new MonthlyBudgetService(pool, now);
    await expect(service.reserve(input(tenant, user, 'cycle'))).rejects.toMatchObject({
      code: 'billing_team_hierarchy_invalid'
    });
    await pool.query("UPDATE identity_users SET status='suspended' WHERE id=$1", [user]);
    await expect(service.reserve(input(tenant, user, 'inactive'))).rejects.toMatchObject({
      code: 'billing_subject_unavailable'
    });
  });
});
