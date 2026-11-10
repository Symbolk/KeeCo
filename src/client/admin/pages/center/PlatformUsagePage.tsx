import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ApiError,
  usageApi,
  type UsageTotals,
  type UsageBreakdown,
  type UsageSummary,
  type UsageTrendPoint
} from '@keeco/shared/api';
import { originalCurrencyAmount } from '@keeco/shared/format';
import { usePlatformUsage } from '@keeco/shared/hooks';
import {
  Alert,
  ListItemButton,
  Button,
  Card,
  Empty,
  Modal,
  Select,
  Skeleton,
  Space,
  Table,
  Tabs,
  Typography
} from '@keeco/components/basic';
import {
  ChartCanvas,
  ProPageContainer,
  UsageNaturalPeriodControl,
  UsageInsightExportButton,
  buildUsageCallVolumeQueryParams,
  type UsageCallVolumePeriod
} from '@keeco/components/advanced';
import { PLATFORM_USAGE_INSIGHT_SECTIONS as sections } from '../shared/UsageInsightHelpers';
import './PlatformResources.css';

type Metric = 'tokens' | 'cost' | 'requests';
type Group = 'byTenant' | 'byProvider' | 'byApiKey';
const groups: Record<Group, string> = {
  byTenant: '企业',
  byProvider: '供应商',
  byApiKey: 'API Key'
};
const unattributed: Record<Group, string> = {
  byTenant: '未归属企业',
  byProvider: '未归属供应商',
  byApiKey: '未归属 API Key'
};
const defaults: Record<Metric, Group> = {
  tokens: 'byTenant',
  cost: 'byProvider',
  requests: 'byApiKey'
};
const trendTitles: Record<Metric, string> = {
  tokens: 'Token 用量趋势',
  cost: '费用趋势',
  requests: '请求数趋势'
};
const numbers = new Intl.NumberFormat('zh-CN');
function amount(row: UsageTotals, code: string) {
  const item = row.costByCurrency?.find((c) => c.currency === code);
  return item
    ? originalCurrencyAmount(item)
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, '')
    : undefined;
}
function params(period: UsageCallVolumePeriod, date: Date) {
  const range = buildUsageCallVolumeQueryParams(period, date, undefined, sections);
  // Picker dates are calendar values. Use Shanghai midnight regardless of the browser timezone.
  const calendar = (iso: string) => {
    const d = new Date(iso);
    return new Date(
      Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - 8 * 3600000
    ).toISOString();
  };
  return {
    ...range,
    from: calendar(range.from!),
    to: calendar(range.to!),
    interval: period === 'year' ? ('month' as const) : range.interval
  };
}
function exportData(data: UsageSummary) {
  const trend = data.trend ?? [];
  return {
    ledger: { from: data.from, to: data.to, meta: data.meta },
    summary: {
      ...data.totals,
      successCount: trend.reduce((a, p) => a + p.successCount, 0),
      failureCount: trend.reduce((a, p) => a + p.failureCount, 0)
    },
    trend,
    breakdown: data.byTenant,
    modelBreakdown: data.byProvider,
    apiKeyBreakdown: data.byApiKey
  };
}
export default function PlatformUsagePage() {
  const [query, write] = useSearchParams();
  const change = (next: Record<string, string>) =>
    write(
      (current) => {
        const copy = new URLSearchParams(current);
        for (const [key, value] of Object.entries(next)) copy.set(key, value);
        return copy;
      },
      { replace: true }
    );
  const requested = query.get('metric');
  const metric: Metric = requested === 'cost' || requested === 'requests' ? requested : 'tokens';
  const g = query.get('group');
  const group: Group =
    g === 'byTenant' || g === 'byProvider' || g === 'byApiKey' ? g : defaults[metric];
  const p = query.get('period');
  const period: UsageCallVolumePeriod = p === 'day' || p === 'month' || p === 'year' ? p : 'week';
  const day =
    query.get('date') ??
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  const parsed = new Date(day + 'T12:00:00');
  const date = Number.isFinite(+parsed) ? parsed : new Date();
  const [cache, setCache] = useState(false);
  const result = usePlatformUsage(params(period, date), { retry: false, staleTime: 60000 });
  const denied = result.error?.status === 401 || result.error?.status === 403;
  const data = denied ? undefined : result.data,
    t = data?.totals,
    trend = data?.trend ?? [],
    codes = t?.costByCurrency?.map((c) => c.currency) ?? [];
  const currency = codes.find((c) => c === query.get('currency')) ?? codes[0];
  const incomplete = data?.meta?.healthStatus === 'degraded';
  const summary = data ? exportData(data) : undefined;
  const number = numbers.format;
  const counts = summary?.summary;
  const otherResults = counts ? counts.requestCount - counts.successCount - counts.failureCount : 0;
  const outcomes = counts
    ? [
        `成功 ${number(counts.successCount)}`,
        `失败 ${number(counts.failureCount)}`,
        ...(otherResults > 0 ? [`其他结果 ${number(otherResults)}`] : [])
      ].join(' · ')
    : '—';
  const cost = t
    ? codes.map((code) => code + ' ' + amount(t, code)).join(' · ') ||
      (t.requestCount ? '未计价' : '无用量')
    : '';
  // The distribution applies to every view, so an explicit choice survives view
  // switches; the per-view default only fills an absent parameter.
  const choose = (value: Metric) => change({ metric: value });
  const chartSeries = (name: string, read: (point: UsageTrendPoint) => number | null) => ({
    type: 'bar',
    stack: 'total',
    name,
    barMaxWidth: 40,
    data: trend.map(read)
  });
  const series =
    metric === 'tokens'
      ? [chartSeries('输入', (p) => p.promptTokens), chartSeries('输出', (p) => p.completionTokens)]
      : metric === 'cost'
        ? [
            chartSeries(currency ?? '原币金额', (p) =>
              currency && amount(p, currency) !== undefined ? Number(amount(p, currency)) : null
            )
          ]
        : [
            chartSeries('成功', (p) => p.successCount),
            chartSeries('失败', (p) => p.failureCount),
            ...(trend.some((p) => p.requestCount - p.successCount - p.failureCount > 0)
              ? [chartSeries('其他结果', (p) => p.requestCount - p.successCount - p.failureCount)]
              : [])
          ];
  const granularity = period === 'day' ? '按小时' : period === 'year' ? '按月' : '按日';
  const yAxisName =
    metric === 'tokens' ? 'Tokens' : metric === 'requests' ? '次' : (currency ?? '');
  const rows = [...(data?.[group] ?? [])].sort((a, b) =>
    metric === 'tokens'
      ? b.totalTokens - a.totalTokens
      : metric === 'requests'
        ? b.requestCount - a.requestCount
        : Number(amount(b, currency ?? '') ?? 0) - Number(amount(a, currency ?? '') ?? 0)
  );
  const refresh = (
    <Button loading={result.isFetching} onClick={() => void result.refetch()}>
      刷新
    </Button>
  );
  return (
    <ProPageContainer surface="admin">
      <div className="keeco-resource-stack">
        <div className="keeco-resource-toolbar keeco-usage-toolbar">
          <UsageNaturalPeriodControl
            period={period}
            anchorDate={date}
            onPeriodChange={(v) => change({ period: v })}
            onAnchorDateChange={(d) =>
              change({
                date: [
                  d.getFullYear(),
                  String(d.getMonth() + 1).padStart(2, '0'),
                  String(d.getDate()).padStart(2, '0')
                ].join('-')
              })
            }
            className="keeco-platform-period"
            variant="toolbar"
          />
          <Space wrap>
            {data?.meta && (
              <Typography.Text type="secondary">
                更新于 {new Date(data.meta.generatedAt).toLocaleTimeString()}
              </Typography.Text>
            )}
            {refresh}
            {summary && (
              <UsageInsightExportButton
                subject={{ scope: 'platform', type: 'platform', name: '全平台' }}
                period={period}
                anchorDate={date}
                {...summary}
                breakdownTitle="企业分布"
                modelBreakdownTitle="供应商分布"
                apiKeyBreakdownTitle="API Key 分布"
                refreshBeforeExport
                fetchInsight={async (selectedPeriod, selectedDate) => {
                  const range = params(selectedPeriod, selectedDate);
                  if (range.from === data?.from && range.to === data?.to) {
                    const refreshed = await result.refetch({ throwOnError: true });
                    return exportData(refreshed.data!);
                  }
                  try {
                    return exportData(await usageApi.platformStatistics(range));
                  } catch (error) {
                    if (error instanceof ApiError && (error.status === 401 || error.status === 403))
                      await result.refetch();
                    throw error;
                  }
                }}
              />
            )}
          </Space>
        </div>
        {result.error && (
          <Alert
            type="error"
            showIcon
            title={denied ? '无权查看平台用量' : '平台用量读取失败'}
            description={result.error.message}
            action={
              <Button
                size="small"
                loading={result.isFetching}
                onClick={() => void result.refetch()}
              >
                重试
              </Button>
            }
          />
        )}
        {result.isPending && <Skeleton active />}
        {data && t && (
          <>
            {incomplete && (
              <Alert
                type="warning"
                showIcon
                title="部分用量尚未完整汇总"
                description={[
                  `待投递 ${data.meta?.pendingDeliveryEvents ?? 0} 次`,
                  `缺少用量证据 ${t.missingUsageRequestCount ?? 0} 次`,
                  `未计价 ${t.unpricedRequestCount ?? 0} 次`,
                  `缺少汇率 ${t.unconvertedRequestCount ?? 0} 次`
                ].join(' · ')}
              />
            )}
            <div className="keeco-usage-choices">
              {(
                [
                  {
                    key: 'tokens',
                    label: t.missingUsageRequestCount ? '已记录 Token' : 'Token 用量',
                    value: number(t.totalTokens),
                    detail: `输入 ${number(t.promptTokens)} · 输出 ${number(t.completionTokens)}`,
                    link: (
                      <Button size="small" inline onClick={() => setCache(true)}>
                        缓存明细
                      </Button>
                    )
                  },
                  {
                    key: 'cost',
                    label: '费用',
                    value: cost,
                    detail: t.unpricedRequestCount
                      ? `已知原币小计 · 未计价 ${number(t.unpricedRequestCount)} 次`
                      : '按原始币种分别展示',
                    link: null
                  },
                  {
                    key: 'requests',
                    label: '请求数',
                    value: number(t.requestCount),
                    detail: outcomes,
                    link: null
                  }
                ] as const
              ).map(({ key, label, value, detail, link }) => (
                <div className="keeco-usage-choice" data-selected={metric === key} key={key}>
                  <ListItemButton
                    className="keeco-usage-choice-main"
                    aria-pressed={metric === key}
                    onClick={() => choose(key)}
                  >
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </ListItemButton>
                  <small className="keeco-usage-choice-detail">
                    <span>{detail}</span>
                    {link}
                  </small>
                </div>
              ))}
            </div>
            <Card
              size="small"
              title={trendTitles[metric]}
              extra={
                <Space wrap size="small">
                  <Typography.Text type="secondary">{granularity} · UTC+8</Typography.Text>
                  {metric === 'cost' && codes.length > 1 && (
                    <Select
                      aria-label="费用币种"
                      value={currency}
                      options={codes.map((value) => ({ value, label: value }))}
                      onChange={(currency) => change({ currency })}
                    />
                  )}
                </Space>
              }
            >
              {trend.length && (metric !== 'cost' || currency) ? (
                <ChartCanvas
                  ariaLabel="按上海时间统计的用量趋势"
                  option={{
                    aria: { enabled: true },
                    tooltip: { trigger: 'axis' },
                    legend: { top: 0, right: 0 },
                    grid: { top: 44, left: 12, right: 12, bottom: 24, containLabel: true },
                    xAxis: {
                      type: 'category',
                      data: trend.map((p) => (period === 'day' ? p.bucket.slice(11, 16) : p.bucket))
                    },
                    yAxis: {
                      type: 'value',
                      name: yAxisName,
                      // Counts stay on integer ticks; costs keep fractional steps.
                      ...(metric === 'cost' ? {} : { minInterval: 1 })
                    },
                    series
                  }}
                />
              ) : (
                <Empty
                  description={
                    metric === 'cost' && t.requestCount
                      ? '暂无已计价金额'
                      : '所选周期暂无已记录用量'
                  }
                />
              )}
            </Card>
            <Tabs
              activeKey={group}
              onChange={(group) => change({ group })}
              items={Object.entries(groups).map(([key, name]) => ({ key, label: name }))}
            />
            <Table<UsageBreakdown>
              rowKey="id"
              size="small"
              scroll={{ x: 600 }}
              dataSource={rows}
              pagination={rows.length > 20 ? { pageSize: 20 } : false}
              locale={{ emptyText: '暂无分布记录' }}
              columns={[
                {
                  title: groups[group],
                  dataIndex: 'label',
                  render: (label: string | null) => label ?? unattributed[group]
                },
                { title: 'Token 用量', align: 'right', dataIndex: 'totalTokens', render: number },
                { title: '请求数', align: 'right', dataIndex: 'requestCount', render: number },
                ...codes.map((code) => ({
                  title: '费用 · ' + code,
                  align: 'right' as const,
                  render: (_: unknown, r: UsageBreakdown) => amount(r, code) ?? '—'
                })),
                ...(t.unpricedRequestCount
                  ? [
                      {
                        title: '未计价请求',
                        align: 'right' as const,
                        dataIndex: 'unpricedRequestCount'
                      }
                    ]
                  : [])
              ]}
            />
            <div className="keeco-usage-table-footer">
              <span>共 {rows.length} 项</span>
              {metric === 'cost' && codes.length > 1 && <span>各币种金额独立合计，互不相加</span>}
              {group === 'byApiKey' && <span>计量记录未提供 API Key 归因</span>}
            </div>
            <Modal
              open={cache}
              title="缓存明细"
              footer={null}
              onCancel={() => setCache(false)}
              overlaySize="compact"
            >
              <div className="keeco-resource-stack">
                {Boolean(t.missingUsageRequestCount) && (
                  <Typography.Text type="secondary">
                    已记录用量，{t.missingUsageRequestCount} 次请求缺少计量。
                  </Typography.Text>
                )}
                {[
                  ['隐式命中', t.implicitCacheHitTokens],
                  ['显式读取', t.explicitCacheReadTokens],
                  ['显式创建', t.explicitCacheCreateTokens]
                ].map(([name, value]) => (
                  <div className="keeco-resource-toolbar" key={name}>
                    <span>{name}</span>
                    <strong>{number(Number(value))} Token</strong>
                  </div>
                ))}
              </div>
            </Modal>
          </>
        )}
      </div>
    </ProPageContainer>
  );
}
