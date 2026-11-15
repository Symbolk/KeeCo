import { formatPicos, receiptAmount } from '@keeco/usage';
import type { CostGovernanceStore, CostGroup } from '../cost-governance.js';
import type { SqliteBudgetStorage } from './budget-store-sqlite.js';
import { SqliteUsageStore } from './usage-store-sqlite.js';
export class SqliteCostGovernanceStore implements CostGovernanceStore {
  constructor(private readonly storage: SqliteBudgetStorage) {}
  async read(tenantId: string, from: string, to: string, interval: 'hour' | 'day') {
    const ledger = await SqliteUsageStore.open(this.storage.database);
    return this.storage.transaction(tenantId, async (tx) => {
      const groups = new Map<string, CostGroup>();
      const currencies = new Map<string, Map<string, bigint>>();
      const logicalRequests = new Map<string, Map<string, { attempt: number; status: string }>>();
      const models = new Map(
        (
          await this.storage.database.query(
            "SELECT id,record FROM model_catalog_entries WHERE tenant_id=? AND entity='model'",
            [tenantId]
          )
        ).rows.map((r) => [String(r.id), JSON.parse(String(r.record))])
      );
      const hasTraces = !!(
        await this.storage.database.query(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='data_model_traces'"
        )
      ).rows.length;
      for await (const event of ledger.scan(tenantId, { from, to })) {
        const local = new Date(new Date(event.createdAt).getTime() + 8 * 3_600_000).toISOString();
        const bucket =
          interval === 'hour'
            ? local.slice(0, 10) + ' ' + local.slice(11, 13) + ':00'
            : local.slice(0, 10);
        const model = event.modelCatalogId || event.modelId || null;
        const modelName = models.get(event.modelCatalogId ?? '')?.name;
        const label =
          typeof modelName === 'string'
            ? modelName
            : modelName?.zh || modelName?.en || event.modelId;
        const traceRow = hasTraces
          ? (
              await this.storage.database.query(
                "SELECT record FROM data_model_traces WHERE request_id=? AND json_extract(record,'$.tenantId')=?",
                [event.requestId, tenantId]
              )
            ).rows[0]
          : undefined;
        const trace = traceRow ? JSON.parse(String(traceRow.record)) : null;
        const unit = event.currency?.trim().toUpperCase() || null;
        const amount = receiptAmount(event);
        const direct = event.billingMode === 'provider-direct';
        const hasTokens = event.errorCode !== 'usage_unavailable';
        const rate =
          unit === 'CNY' ||
          tx.list('rate').some((r) => r.base_currency === unit && r.quote_currency === 'CNY');
        const dimensions: [CostGroup['dimension'], string | null, string | null][] = [
          ['summary', null, null],
          ['trend', bucket, bucket],
          ['agent', trace?.agentId ?? null, trace?.agentName ?? null],
          ['model', model, label]
        ];
        for (const [dimension, id, label] of dimensions) {
          const key = JSON.stringify([dimension, id]);
          let group = groups.get(key);
          if (!group) {
            group = {
              dimension,
              id,
              label,
              requests: 0,
              attempts: 0,
              success: 0,
              failure: 0,
              input: null,
              output: null,
              tokens: null,
              implicitRead: null,
              explicitRead: null,
              cacheWrite: null,
              missingTokens: 0,
              missingCost: 0,
              missingRate: 0,
              missingRateCurrencies: [],
              directBilling: 0,
              costs: []
            };
            groups.set(key, group);
            currencies.set(key, new Map());
            logicalRequests.set(key, new Map());
          }
          const logical = logicalRequests.get(key)!;
          group.attempts = (group.attempts ?? 0) + 1;
          const request = event.logicalRequestId ?? event.requestId;
          if ((logical.get(request)?.attempt ?? 0) <= (event.attemptIndex ?? 0))
            logical.set(request, { attempt: event.attemptIndex ?? 0, status: event.status });
          group.missingTokens += Number(!hasTokens);
          group.missingCost += Number(!direct && (amount === null || unit === null));
          group.directBilling += Number(direct);
          if (!direct && amount !== null && unit !== null && !rate) {
            group.missingRate++;
            if (!group.missingRateCurrencies.includes(unit)) group.missingRateCurrencies.push(unit);
          }
          if (hasTokens) {
            group.input = (group.input ?? 0) + event.usage.promptTokens;
            group.output = (group.output ?? 0) + event.usage.completionTokens;
            group.tokens = (group.tokens ?? 0) + event.usage.totalTokens;
            const implicit =
              event.usage.implicitCacheHitTokens ??
              (!event.protocol.startsWith('anthropic.') ? event.usage.cacheReadTokens : undefined);
            const explicit =
              event.usage.explicitCacheReadTokens ??
              (event.protocol.startsWith('anthropic.') ? event.usage.cacheReadTokens : undefined);
            if (implicit !== undefined) group.implicitRead = (group.implicitRead ?? 0) + implicit;
            if (explicit !== undefined) group.explicitRead = (group.explicitRead ?? 0) + explicit;
            if (event.usage.cacheWriteTokens !== undefined)
              group.cacheWrite = (group.cacheWrite ?? 0) + event.usage.cacheWriteTokens;
          }
          if (!direct && unit !== null && amount !== null) {
            const costs = currencies.get(key)!;
            costs.set(unit, (costs.get(unit) ?? 0n) + amount);
          }
        }
      }
      for (const [key, group] of groups) {
        const logical = [...logicalRequests.get(key)!.values()];
        group.requests = logical.length;
        group.success = logical.filter((row) => row.status === 'succeeded').length;
        group.failure = logical.filter((row) => row.status === 'failed').length;
        group.costs = Array.from(currencies.get(key)!, ([currency, amount]) => ({
          currency,
          amount: formatPicos(amount)
        })).sort((a, b) => a.currency.localeCompare(b.currency));
        group.missingRateCurrencies.sort();
      }
      return {
        groups: Array.from(groups.values()).sort(
          (a, b) =>
            a.dimension.localeCompare(b.dimension) ||
            b.requests - a.requests ||
            (a.id ?? '').localeCompare(b.id ?? '')
        ),
        cycleDay: tx.get('tenant', tenantId)?.billing_cycle_day ?? null
      };
    });
  }
}
