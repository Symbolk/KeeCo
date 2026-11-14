import type {
  ModelUsageHistoryPage,
  ModelUsageHistoryQuery,
  ModelUsageHistoryRow
} from '@keeco/contracts/model-usage';
import { formatPicos } from '@keeco/usage';
import { ORIGINAL_COST, MISSING_USAGE } from './usage-statistics-sql.js';

export type UsageHistorySubject = { userId: string } | { accountId: string };
type Cell = string | number | null;
type Query = (sql: string, params: (string | number)[]) => Promise<Record<string, Cell>[]>;

const postgres = {
  provider: "coalesce(nullif(e.provider_id,''),'')",
  model: "coalesce(nullif(e.model_catalog_id,''),e.model_id,'')",
  providerLabel: "coalesce(nullif(p.name,''),nullif(e.provider_id,''))",
  modelLabel:
    "coalesce(nullif(m.name->>'zh',''),nullif(m.name->>'en',''),nullif(e.model_id,''),e.model_catalog_id)",
  joins:
    'LEFT JOIN model_providers p ON p.id=e.provider_id AND p.tenant_id=e.tenant_id LEFT JOIN models m ON m.id=e.model_catalog_id AND m.tenant_id=e.tenant_id',
  user: 'e.subject_user_id',
  account: 'e.account_id',
  detail: `to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS stamp,
    CASE WHEN ${MISSING_USAGE} THEN NULL ELSE e.total_tokens END AS tokens,
    ${ORIGINAL_COST}::text AS cost, NULL AS micros, e.currency AS currency`
};
const sqlite = {
  provider: "coalesce(e.record->>'$.providerId','')",
  model: "coalesce(nullif(e.record->>'$.modelCatalogId',''),e.record->>'$.modelId','')",
  providerLabel: "coalesce(nullif(p.record->>'$.name',''),nullif(e.record->>'$.providerId',''))",
  modelLabel:
    "coalesce(nullif(m.record->>'$.name.zh',''),nullif(m.record->>'$.name.en',''),CASE WHEN json_type(m.record,'$.name')='text' THEN m.record->>'$.name' END,nullif(e.record->>'$.modelId',''),e.record->>'$.modelCatalogId')",
  joins:
    "LEFT JOIN model_catalog_entries p ON p.id=e.record->>'$.providerId' AND p.entity='provider' AND p.tenant_id=e.tenant_id LEFT JOIN model_catalog_entries m ON m.id=e.record->>'$.modelCatalogId' AND m.entity='model' AND m.tenant_id=e.tenant_id",
  user: "e.record->>'$.subjectUserId'",
  account: "e.record->>'$.accountId'",
  detail: `e.created_at AS stamp, CASE WHEN e.record->>'$.errorCode'='usage_unavailable' THEN NULL
    ELSE e.record->>'$.usage.totalTokens' END AS tokens, e.record->>'$.costDecimal' AS cost,
    e.record->>'$.costMicros' AS micros, e.record->>'$.currency' AS currency`
};

export async function readModelUsageHistory(
  engine: 'postgresql' | 'sqlite',
  query: Query,
  tenantId: string,
  subject: UsageHistorySubject,
  filters: ModelUsageHistoryQuery
): Promise<ModelUsageHistoryPage> {
  const pg = engine === 'postgresql';
  const fields = pg ? postgres : sqlite;
  const params: (string | number)[] = [];
  const bind = (value: string | number) => {
    params.push(value);
    return (pg ? '$' : '?') + params.length;
  };
  const conditions = [`e.tenant_id=${bind(tenantId)}`];
  if ('userId' in subject) conditions.push(`${fields.user}=${bind(subject.userId)}`);
  else {
    const account = bind(subject.accountId);
    conditions.push(`(${fields.account}=${account} OR (${fields.account} IS NULL AND EXISTS (
      SELECT 1 FROM billing_account_subjects s WHERE s.tenant_id=e.tenant_id AND s.user_id=${fields.user} AND s.account_id=${account})))`);
  }
  const source = () => `FROM usage_events e ${fields.joins} WHERE ${conditions.join(' AND ')}`;
  async function choices(id: string, label: string) {
    const rows = await query(
      `SELECT ${id} AS value, max(${label}) AS label ${source()} GROUP BY 1 ORDER BY 2,1`,
      params
    );
    return rows.map((row) => ({
      value: String(row.value),
      label: row.label == null ? null : String(row.label)
    }));
  }
  const providers = await choices(fields.provider, fields.providerLabel);
  if (filters.provider !== undefined)
    conditions.push(`${fields.provider}=${bind(filters.provider)}`);
  const models = await choices(fields.model, fields.modelLabel);
  if (filters.model !== undefined) conditions.push(`${fields.model}=${bind(filters.model)}`);
  if (filters.before && filters.beforeId)
    conditions.push(`(e.created_at,e.id)<(${bind(filters.before)},${bind(filters.beforeId)})`);

  const records = await query(
    `SELECT e.id,${fields.detail},${fields.providerLabel} AS provider_label,${fields.modelLabel} AS model_label
    ${source()} ORDER BY e.created_at DESC,e.id DESC LIMIT 26`,
    params
  );
  const rows: ModelUsageHistoryRow[] = records.slice(0, 25).map((row) => ({
    id: String(row.id),
    createdAt: String(row.stamp),
    providerLabel: row.provider_label == null ? null : String(row.provider_label),
    modelLabel: row.model_label == null ? null : String(row.model_label),
    totalTokens: row.tokens == null ? null : Number(row.tokens),
    costDecimal:
      row.cost != null
        ? String(row.cost)
        : row.micros == null
          ? null
          : formatPicos(BigInt(row.micros) * 1_000_000n),
    currency: row.currency == null ? null : String(row.currency).trim() || null
  }));
  const last = rows.at(-1);
  return {
    providers,
    models,
    rows,
    next:
      records.length > rows.length && last ? { before: last.createdAt, beforeId: last.id } : null
  };
}
