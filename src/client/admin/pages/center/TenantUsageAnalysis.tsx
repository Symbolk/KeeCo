import { useState } from 'react';
import { Alert, Button, InlineTabs, Input, QueryState, Select } from '@keeco/components/basic';
import { DataTable } from '@keeco/components';
import { usePlatformUsage, useTenants } from '@keeco/shared/hooks';
import type { UsageBreakdown, UsageTotals } from '@keeco/shared/api';
import { formatTokens, formatYuan } from '@keeco/shared/domain';
import { HomeUsageTrend } from '../shared/analysis/HomeUsageTrend';
import { type AnalysisTrendMetric } from '../shared/analysis/analysisMetrics';
import { PLATFORM_TENANT_ANALYSIS_SECTIONS } from '../shared/UsageInsightHelpers';
import '../shared/analysis/ConsoleHomeAnalysis.css';

function hasCompleteCost(value?: UsageTotals) {
  return Boolean(
    value &&
    !value.unpricedRequestCount &&
    !value.unconvertedRequestCount &&
    (!value.pricingStatus || value.pricingStatus === 'complete') &&
    value.cost != null &&
    String(value.cost).trim() &&
    Number.isFinite(Number(value.cost))
  );
}
function tokenText(value: UsageTotals) {
  return value.missingUsageRequestCount
    ? 'Token 计量不完整'
    : formatTokens(value.totalTokens, 'en');
}
function costText(value: UsageTotals | undefined) {
  return hasCompleteCost(value) ? formatYuan(Number(value?.cost)) : '费用未完整计价';
}

export function TenantUsageAnalysis({ onBack }: { onBack: () => void }) {
  const [month, setMonth] = useState(() =>
    new Intl.DateTimeFormat('sv-SE', {
      year: 'numeric',
      month: '2-digit',
      timeZone: 'Asia/Shanghai'
    }).format(new Date())
  );
  const [metric, setMetric] = useState<AnalysisTrendMetric>('tokens');
  const [interval, setInterval] = useState<'day' | 'month'>('day');
  const [tenantId, setTenantId] = useState('');
  const usage = usePlatformUsage(
    {
      month,
      interval,
      sections: PLATFORM_TENANT_ANALYSIS_SECTIONS,
      ...(tenantId ? { tenantId } : {})
    },
    { retry: false }
  );
  const tenants = useTenants();
  const scoped = Boolean(tenantId);
  const selectedTenant = scoped ? tenants.data?.find((t) => t.id === tenantId) : undefined;
  const denied = usage.error?.status === 401 || usage.error?.status === 403;
  const summary = denied ? undefined : usage.data?.totals;
  const state = scoped
    ? selectedTenant
      ? selectedTenant.status === 'active'
        ? '正常'
        : '已冻结'
      : '—'
    : tenants.data && tenants.error?.status !== 401 && tenants.error?.status !== 403
      ? `${tenants.data.filter((t) => t.status === 'active').length} 正常 / ${tenants.data.filter((t) => t.status === 'suspended').length} 冻结`
      : '—';
  const points = usage.data?.trend;
  const pendingOnly = Boolean(usage.data?.meta?.hasMissingEvents && summary?.requestCount === 0);
  const missingCost = metric === 'cost' && points?.some((row) => !hasCompleteCost(row));
  const missingTokens = metric === 'tokens' && points?.some((row) => row.missingUsageRequestCount);
  const charts = points?.map((point) => ({
    x: interval === 'day' ? point.bucket.slice(5, 10).replace('-', '/') : point.bucket.slice(0, 7),
    y:
      metric === 'tokens'
        ? point.totalTokens
        : metric === 'requests'
          ? point.requestCount
          : Number(point.cost)
  }));
  return (
    <div className="tenant-usage-analysis">
      <div className="tenant-analysis-tools">
        <Input
          type="month"
          aria-label="统计月份"
          value={month}
          onChange={(event) => {
            if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) setMonth(event.target.value);
          }}
        />
        <Select
          aria-label="企业范围"
          value={tenantId}
          options={[
            { value: '', label: '全部企业' },
            ...(tenants.data ?? []).map((tenant) => ({
              value: tenant.id,
              label: tenant.name
            }))
          ]}
          onChange={setTenantId}
        />
        <Button type="link" onClick={onBack}>
          返回企业列表
        </Button>
      </div>
      <div className="keeco-console-home-metrics">
        {[
          ['Token', summary && !pendingOnly ? tokenText(summary) : '—', month],
          ['费用', summary && !pendingOnly ? costText(summary) : '—', month],
          ['调用次数', pendingOnly ? '—' : (summary?.requestCount.toLocaleString() ?? '—'), month],
          ['企业状态', state, scoped ? (selectedTenant?.name ?? '—') : '全部企业']
        ].map(([label, value, note]) => (
          <section className="keeco-console-home-metric" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{note}</small>
          </section>
        ))}
      </div>
      {tenants.error && (
        <Alert
          type="error"
          title="企业状态读取失败"
          action={<Button onClick={() => void tenants.refetch()}>重试</Button>}
        />
      )}
      <QueryState
        isLoading={usage.isLoading}
        error={usage.error}
        data={usage.data}
        isEmpty={() => false}
        errorMessage={denied ? '无权查看企业用量' : '企业用量读取失败'}
        onRetry={() => void usage.refetch()}
      >
        {(data) => (
          <>
            {data.meta?.hasMissingEvents && (
              <Alert
                type="warning"
                title={scoped ? '该企业部分用量尚未归集' : '部分用量尚未归集'}
              />
            )}
            <section className="keeco-console-home-chart">
              <div className="tenant-analysis-tools">
                <h2>用量趋势</h2>
                <div className="tenant-analysis-switches">
                  <InlineTabs
                    activeKey={metric}
                    onChange={(key) => setMetric(key as AnalysisTrendMetric)}
                    items={[
                      { key: 'tokens', label: 'Token' },
                      { key: 'cost', label: '费用' },
                      { key: 'requests', label: '调用次数' }
                    ]}
                  />
                  <Select
                    aria-label="时间粒度"
                    value={interval}
                    options={[
                      { value: 'day', label: '按日' },
                      { value: 'month', label: '按月' }
                    ]}
                    onChange={setInterval}
                  />
                </div>
              </div>
              {pendingOnly ? (
                <p>{scoped ? '该企业本月用量尚未归集' : '本月用量尚未归集'}</p>
              ) : missingTokens ? (
                <p>Token 计量不完整</p>
              ) : missingCost ? (
                <p>费用未完整计价</p>
              ) : charts?.length ? (
                <HomeUsageTrend data={charts} metric={metric} interval={interval} />
              ) : (
                <p>
                  {points ? (scoped ? '该企业本月暂无调用' : '本月暂无调用') : '用量趋势暂不可用'}
                </p>
              )}
            </section>
            <div className="keeco-console-home-charts">
              <section className="keeco-console-home-chart">
                <h2>企业用量</h2>
                <DataTable<UsageBreakdown>
                  rowKey="id"
                  pagination={false}
                  tableLayout="auto"
                  scroll={{ x: 'max-content' }}
                  dataSource={data.byTenant ?? []}
                  locale={{
                    emptyText: data.byTenant
                      ? scoped
                        ? '该企业本月暂无用量'
                        : '暂无企业用量'
                      : '企业用量暂不可用'
                  }}
                  columns={[
                    { title: '企业', dataIndex: 'label' },
                    {
                      title: 'Token',
                      align: 'right',
                      render: (_, row) => tokenText(row)
                    },
                    { title: '费用', align: 'right', render: (_, row) => costText(row) },
                    {
                      title: '调用次数',
                      align: 'right',
                      render: (_, row) => row.requestCount.toLocaleString()
                    }
                  ]}
                />
              </section>
              <section className="keeco-console-home-chart">
                <h2>模型用量</h2>
                {data.byModel?.length ? (
                  <ul className="tenant-analysis-models">
                    {data.byModel.map((row) => (
                      <li key={row.id}>
                        <span>{row.label}</span>
                        <strong>{tokenText(row)}</strong>
                        <small>{costText(row)}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    {data.byModel
                      ? scoped
                        ? '该企业本月暂无模型用量'
                        : '暂无模型用量'
                      : '模型用量暂不可用'}
                  </p>
                )}
              </section>
            </div>
          </>
        )}
      </QueryState>
    </div>
  );
}
