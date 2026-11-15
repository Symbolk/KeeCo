import { readModelUsageHistory, type UsageHistorySubject } from './model-usage-history.js';
import type { ModelUsageHistoryQuery } from '@keeco/contracts/model-usage';
import { SqliteBudgetStorage, type SqliteBudgetTransaction } from './budget-store-sqlite.js';
import type { SqliteDatabase } from '@keeco/storage/local';
import {
  decimalToPicos,
  formatPicos,
  deserializeOutboxEvent,
  type UsageEventRecord
} from '@keeco/usage';
import type { TotalsRow } from '../usage-statistics-projection.js';
import type {
  UsageStatisticsStore,
  UsageStatisticsSnapshot,
  UsageStatisticsData,
  UsageStatisticsFilter,
  UsageDimension,
  UsageGroup
} from './usage-statistics-store.js';
import { SqliteUsageStore } from './usage-store-sqlite.js';

const empty = (): TotalsRow => ({
  request_count: 0,
  prompt_tokens: 0,
  completion_tokens: 0,
  total_tokens: 0,
  cached_tokens: 0,
  implicit_cache_hit_tokens: 0,
  explicit_cache_read_tokens: 0,
  explicit_cache_create_tokens: 0,
  cost_decimal: '0',
  settled_cost: '0',
  unconverted_count: 0,
  unpriced_count: 0,
  missing_usage_count: 0
});
function merge(target: TotalsRow, row: TotalsRow) {
  for (const field of Object.keys(empty()) as (keyof TotalsRow)[]) {
    if (field === 'cost_decimal' || field === 'settled_cost')
      target[field] = formatPicos(decimalToPicos(target[field]) + decimalToPicos(row[field]));
    else target[field] += row[field];
  }
}
function receipt(event: UsageEventRecord): TotalsRow {
  const row = empty();
  const usage = event.usage;
  row.request_count = 1;
  row.prompt_tokens = usage.promptTokens;
  row.completion_tokens = usage.completionTokens;
  row.total_tokens = usage.totalTokens;
  row.implicit_cache_hit_tokens =
    usage.implicitCacheHitTokens ??
    (event.protocol.startsWith('anthropic.') ? 0 : (usage.cacheReadTokens ?? 0));
  row.explicit_cache_read_tokens =
    usage.explicitCacheReadTokens ??
    (event.protocol.startsWith('anthropic.') ? (usage.cacheReadTokens ?? 0) : 0);
  row.cached_tokens = row.implicit_cache_hit_tokens + row.explicit_cache_read_tokens;
  row.explicit_cache_create_tokens = usage.cacheWriteTokens ?? 0;
  row.missing_usage_count = Number(event.errorCode === 'usage_unavailable');
  const cost =
    event.costDecimal ??
    (event.costMicros == null ? null : formatPicos(event.costMicros * 1_000_000n));
  row.unpriced_count = Number(cost === null || !event.currency?.trim());
  if (cost !== null) row.cost_decimal = cost;
  if (!row.unpriced_count) {
    if (event.currency?.trim().toUpperCase() === 'CNY') row.settled_cost = cost!;
    else row.unconverted_count = 1;
  }
  return row;
}
/** The budget transaction serializes corrections with reporting. Every section
 * derives from the same receipt population and exact decimal sums. */
export class SqliteUsageStatisticsStore implements UsageStatisticsStore {
  constructor(private readonly database: SqliteDatabase) {}
  async snapshot<T>(
    work: (view: UsageStatisticsSnapshot) => Promise<T>,
    tenantId?: string | null
  ): Promise<T> {
    const budget = await SqliteBudgetStorage.open(this.database);
    return budget.transaction(tenantId ?? '*', (tx) =>
      work(new SqliteUsageStatisticsSnapshot(this.database, budget, tx))
    );
  }
}
class SqliteUsageStatisticsSnapshot implements UsageStatisticsSnapshot {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly budget: SqliteBudgetStorage,
    private readonly tx: SqliteBudgetTransaction
  ) {}
  async history(tenantId: string, subject: UsageHistorySubject, filters: ModelUsageHistoryQuery) {
    await SqliteUsageStore.open(this.db);
    return readModelUsageHistory(
      'sqlite',
      async (sql, params) =>
        (await this.db.query(sql, params)).rows as Record<string, string | number | null>[],
      tenantId,
      subject,
      filters
    );
  }
  async cycleDay(tenantId: string): Promise<number | null> {
    return this.tx.get('tenant', tenantId)?.billing_cycle_day ?? null;
  }
  async memberQuota(tenantId: string, userId: string, period: string): Promise<unknown> {
    return this.budget.service.userViewInTransaction(this.tx, tenantId, userId, period);
  }
  async selfFilter(tenantId: string, userId: string) {
    const owner = (
      await this.db.query(
        `SELECT 1 FROM host_owners o JOIN identity_users u ON u.id=o.owner_user_id
      WHERE o.tenant_id=? AND o.owner_user_id=? AND u.status='active'`,
        [tenantId, userId]
      )
    ).rows[0];
    if (owner) return { userId };
    const membership = (
      await this.db.query(
        `SELECT m.account_id FROM identity_account_memberships m JOIN identity_users u ON u.id=m.user_id
      WHERE u.tenant_id=? AND u.id=? AND u.status='active'`,
        [tenantId, userId]
      )
    ).rows[0];
    return membership ? { accountId: String(membership.account_id) } : null;
  }
  async read(
    filter: UsageStatisticsFilter,
    wanted: Set<string>,
    interval: string,
    platform: boolean
  ): Promise<UsageStatisticsData> {
    const ledger = await SqliteUsageStore.open(this.db);
    const accounts = new Map(
      (await this.db.query('SELECT user_id,account_id FROM billing_account_subjects')).rows.map(
        (r) => [String(r.user_id), String(r.account_id)]
      )
    );
    const teamUsers = filter.teamId ? new Set<string>() : null;
    if (teamUsers) {
      const teams = this.tx
        .list('team')
        .filter((team) => !team.deleted && team.tenant_id === filter.tenantId);
      const ids = new Set(teams.some((team) => team.id === filter.teamId) ? [filter.teamId!] : []);
      for (let changed = true; changed;) {
        changed = false;
        for (const team of teams)
          if (ids.has(team.parent_team_id) && !ids.has(team.id)) {
            ids.add(team.id);
            changed = true;
          }
      }
      for (const member of this.tx.list('member'))
        if (ids.has(member.team_id)) teamUsers.add(member.user_id);
    }
    const matches = (event: { accountId?: string | null; subjectUserId?: string | null }) =>
      (!filter.accountId ||
        (event.accountId ?? accounts.get(event.subjectUserId ?? '')) === filter.accountId) &&
      (!filter.userId || event.subjectUserId === filter.userId) &&
      (!teamUsers || teamUsers.has(event.subjectUserId ?? ''));

    const names = new Map<string, string>();
    for (const row of (await this.db.query('SELECT id,name FROM identity_tenants')).rows)
      names.set('tenant:' + row.id, String(row.name));
    for (const row of (await this.db.query('SELECT id,display_name FROM identity_users')).rows)
      names.set('user:' + row.id, String(row.display_name));
    if (wanted.has('by_model') || wanted.has('by_provider'))
      for (const row of (
        await this.db.query(
          "SELECT entity,id,record FROM model_catalog_entries WHERE entity IN('model','provider') AND deleted=0"
        )
      ).rows) {
        const record = JSON.parse(String(row.record));
        const name = record.name;
        names.set(
          String(row.entity) + ':' + row.id,
          typeof name === 'string' ? name : name?.zh || name?.en || String(row.id)
        );
      }
    const data: UsageStatisticsData = {
      totals: [],
      currencies: {},
      breakdowns: {},
      trend: [],
      trendCurrencies: [],
      activeUsers: 0,
      evidence: { last: null, successful: null, missing_usage: 0, unpriced: 0, unconverted: 0 },
      delivery: { pending: 0, failed: 0, oldest: null }
    };
    const group = (
      dimension: UsageDimension,
      event: UsageEventRecord
    ): [string | null, string | null] => {
      const id =
        dimension === 'tenant'
          ? event.tenantId
          : dimension === 'model'
            ? event.modelCatalogId || event.modelId || null
            : dimension === 'provider'
              ? event.providerId
              : dimension === 'user'
                ? event.subjectUserId
                : dimension === 'status'
                  ? event.status
                  : null;
      return [
        id,
        id
          ? (names.get(dimension + ':' + id) ?? (dimension === 'model' ? event.modelId : id))
          : null
      ];
    };
    const groups = new Map<
      string,
      Map<
        string,
        { id: string | null; label: string | null; row: TotalsRow; currency: string | null }
      >
    >();
    const addGroup = (
      key: string,
      id: string | null,
      label: string | null,
      currency: string | null,
      row: TotalsRow
    ) => {
      let map = groups.get(key);
      if (!map) {
        map = new Map();
        groups.set(key, map);
      }
      const identity = JSON.stringify([id, currency]);
      let entry = map.get(identity);
      if (!entry) {
        entry = { id, label, currency, row: empty() };
        map.set(identity, entry);
      }
      merge(entry.row, row);
    };
    const trends = new Map<
      string,
      { row: TotalsRow; success: number; failure: number; users: Set<string> }
    >();
    const active = new Set<string>();
    for (const dimension of [
      'tenant',
      'provider',
      'model',
      'user',
      'agent',
      'status',
      'operation',
      'instance',
      'application',
      'team',
      'api_key'
    ] as UsageDimension[]) {
      if (!wanted.has('by_' + dimension)) continue;
      const currencies =
        dimension === 'tenant' ||
        (platform && ['provider', 'model', 'api_key'].includes(dimension));
      if (currencies) data.currencies[dimension] = [];
      else data.breakdowns[dimension] = [];
    }
    for await (const event of ledger.scan(filter.tenantId, { from: filter.from, to: filter.to })) {
      if (!matches(event)) continue;
      const row = receipt(event);
      const currency = event.currency;
      const reservation = this.tx.get(
        'reservation',
        JSON.stringify([event.tenantId, event.requestId])
      );
      if (reservation?.state === 'settled') {
        row.settled_cost = reservation.actual_cost;
        row.unconverted_count = 0;
      } else if (row.unconverted_count) {
        const date = new Date(new Date(event.createdAt).getTime() + 8 * 3_600_000)
          .toISOString()
          .slice(0, 10);
        const rates = this.tx
          .list('rate')
          .filter(
            (rate) =>
              rate.base_currency === event.currency?.toUpperCase() && rate.quote_currency === 'CNY'
          );
        const prior = rates
          .filter((rate) => rate.rate_date <= date)
          .sort((a, b) => String(b.rate_date).localeCompare(String(a.rate_date)));
        const rate =
          prior[0] ??
          rates.sort((a, b) => String(a.rate_date).localeCompare(String(b.rate_date)))[0];
        if (rate) {
          row.settled_cost = formatPicos(
            (decimalToPicos(row.cost_decimal) * decimalToPicos(rate.rate) + 500_000_000_000n) /
              1_000_000_000_000n
          );
          row.unconverted_count = 0;
        }
      }
      addGroup('totals', '', null, currency, row);
      if (event.subjectUserId) active.add(event.subjectUserId);
      const at = new Date(event.createdAt);
      if (!data.evidence.last || at > data.evidence.last) data.evidence.last = at;
      if (
        event.status === 'succeeded' &&
        (!data.evidence.successful || at > data.evidence.successful)
      )
        data.evidence.successful = at;
      data.evidence.missing_usage += row.missing_usage_count;
      data.evidence.unpriced += row.unpriced_count;
      data.evidence.unconverted += row.unconverted_count;
      for (const dimension of [
        'tenant',
        'provider',
        'model',
        'user',
        'agent',
        'status',
        'operation',
        'instance',
        'application',
        'team',
        'api_key'
      ] as UsageDimension[]) {
        if (!wanted.has('by_' + dimension)) continue;
        let [id, label] = group(dimension, event);
        const currencies =
          dimension === 'tenant' ||
          (platform &&
            (dimension === 'provider' || dimension === 'model' || dimension === 'api_key'));
        if (currencies && id === null) {
          id = 'usage:unattributed-' + dimension.replace('_', '-');
          label =
            dimension === 'provider'
              ? '未归属供应商'
              : dimension === 'model'
                ? '未记录模型'
                : '未归属 API Key';
        }
        if (!currencies && id === null && dimension !== 'model' && dimension !== 'agent') continue;
        addGroup(
          (currencies ? 'currency:' : 'breakdown:') + dimension,
          id,
          label,
          currencies ? currency : null,
          row
        );
      }
      const local = new Date(at.getTime() + 8 * 3_600_000).toISOString();
      const bucket =
        interval === 'month'
          ? local.slice(0, 7)
          : interval === 'hour'
            ? local.slice(0, 13) + ':00:00'
            : local.slice(0, 10);
      let trend = trends.get(bucket);
      if (!trend) {
        trend = { row: empty(), success: 0, failure: 0, users: new Set() };
        trends.set(bucket, trend);
      }
      merge(trend.row, row);
      trend.success += Number(event.status === 'succeeded');
      trend.failure += Number(event.status === 'failed');
      if (event.subjectUserId) trend.users.add(event.subjectUserId);
      if (platform) addGroup('trend', bucket, '', currency, row);
    }
    data.totals = Array.from(groups.get('totals')?.values() ?? [], (v) => ({
      ...v.row,
      currency: v.currency
    }));
    data.activeUsers = active.size;
    for (const [key, rows] of groups) {
      if (!key.includes(':')) continue;
      const [kind, dimension] = key.split(':') as ['currency' | 'breakdown', UsageDimension];
      if (kind === 'currency')
        data.currencies[dimension] = Array.from(rows.values(), (v) => ({
          ...v.row,
          id: v.id!,
          label: v.label!,
          currency: v.currency
        }));
      else {
        const ordered = Array.from(rows.values()).sort(
          (a, b) =>
            b.row.total_tokens - a.row.total_tokens || (a.id ?? '').localeCompare(b.id ?? '')
        );
        const complete = dimension === 'agent' || dimension === 'model';
        const combined = new Map<string, UsageGroup>();
        for (const [index, value] of ordered.entries()) {
          if (!complete && index >= 100) break;
          const id =
            value.id === null
              ? 'usage:unattributed-' + dimension
              : complete && index >= 98
                ? 'usage:other-' + dimension
                : value.id;
          const label =
            value.id === null
              ? dimension === 'agent'
                ? '未归属智能体的调用'
                : '未记录模型'
              : complete && index >= 98
                ? dimension === 'agent'
                  ? '其他智能体'
                  : '其他模型'
                : (value.label ?? id);
          let entry = combined.get(id);
          if (!entry) {
            entry = { ...empty(), id, label };
            combined.set(id, entry);
          }
          merge(entry, value.row);
        }
        data.breakdowns[dimension] = Array.from(combined.values()).sort(
          (a, b) => b.total_tokens - a.total_tokens || a.id.localeCompare(b.id)
        );
      }
    }
    if (wanted.has('by_api_key') && !platform) data.currencies.api_key = [];
    data.trend = Array.from(trends, ([bucket, t]) => ({
      ...t.row,
      bucket,
      success_count: t.success,
      failure_count: t.failure,
      active_user_count: t.users.size,
      latency_p50_ms: null,
      latency_p95_ms: null
    })).sort((a, b) => a.bucket.localeCompare(b.bucket));
    data.trendCurrencies = Array.from(groups.get('trend')?.values() ?? [], (v) => ({
      ...v.row,
      id: v.id!,
      label: '',
      currency: v.currency
    }));
    const pending = (
      await this.db.query(
        `SELECT o.event,o.attempts,o.created_at FROM usage_outbox o
      WHERE o.created_at>=? AND o.created_at<? AND (? IS NULL OR json_extract(o.event,'$.tenantId')=?)
      AND NOT EXISTS(SELECT 1 FROM usage_events e WHERE e.tenant_id=json_extract(o.event,'$.tenantId') AND e.request_id=json_extract(o.event,'$.requestId'))`,
        [filter.from, filter.to, filter.tenantId, filter.tenantId]
      )
    ).rows;
    for (const row of pending) {
      if (!matches(deserializeOutboxEvent(JSON.parse(String(row.event))))) continue;
      data.delivery.pending++;
      data.delivery.failed += Number(Number(row.attempts) > 0);
      const at = new Date(String(row.created_at));
      if (!data.delivery.oldest || at < data.delivery.oldest) data.delivery.oldest = at;
    }
    return data;
  }
}
