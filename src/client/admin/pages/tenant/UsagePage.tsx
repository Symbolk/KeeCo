import { Fragment, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, ContentState, InlineTabs, ListItemButton } from '@keeco/components/basic';
import { DataTable } from '@keeco/components';
import {
  ManagementList,
  managementListColumnWidth
} from '@keeco/components/advanced/ManagementList';
import { ApiError } from '@keeco/shared/api';
import { ProPageContainer } from '@keeco/components/advanced';
import { rebaseAdminHref, useAdminRouteQuery } from '../../routing';
import { gatewayRequestTracesPath } from './gatewayRequestNavigation';
import { CostRangeFields } from './cost/CostRangeFields';
import { CostReportExport } from './cost/CostReportExport';
import { CostTrend, type CostMetric } from './cost/CostTrend';
import {
  apiKeyUnavailable,
  chartCurrency,
  costTrendNote,
  countLabel,
  fetchCostReport,
  gapSentence,
  moneyLabel,
  periodOptions,
  rangeBounds,
  readCostRange,
  type CostGroup,
  type CostRange
} from './cost/costReport';
import './cost/CostGovernance.css';

const metrics = [
  { key: 'tokens', label: 'Token 用量' },
  { key: 'cost', label: '费用' },
  { key: 'requests', label: '请求数' }
];
const distributions = [
  { key: 'agent', label: '智能体分布' },
  { key: 'model', label: '模型用量' },
  { key: 'key', label: 'API Key 用量' }
];

export default function UsagePage() {
  const { tid } = useAdminRouteQuery();
  return <TenantUsage key={tid} tenantId={tid} />;
}

function TenantUsage({ tenantId }: { tenantId: string }) {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const range = readCostRange(params);
  const metric = (metrics.find((x) => x.key === params.get('metric'))?.key ??
    'tokens') as CostMetric;
  const distribution =
    distributions.find((x) => x.key === params.get('distribution'))?.key ?? 'agent';
  const detail =
    params.get('detail') === 'tokens' || params.get('detail') === 'missing'
      ? params.get('detail')
      : null;
  const [exporting, setExporting] = useState(false);
  const query = useQuery({
    queryKey: ['usage', 'cost-governance', tenantId, range.start, range.end],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: ({ signal }) => fetchCostReport(tenantId, range, signal)
  });
  const denied = query.error instanceof ApiError && [401, 403].includes(query.error.status);
  const report = denied ? undefined : query.data;
  const summary = report?.summary;
  const unknown = report?.byAgent.find((x) => x.id === null)?.requests ?? 0;
  const update = (fields: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(fields)) {
          if (value === null) next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true }
    );
  const changeRange = (next: CostRange) => update({ ...next });
  const retry = (
    <Button
      color="primary"
      type="text"
      loading={query.isFetching}
      onClick={() => void query.refetch()}
    >
      重试
    </Button>
  );
  const cached = Boolean(report && query.error);
  const stamp = report && new Date(report.generatedAt).toLocaleString('zh-CN', { hour12: false });
  const refresh = (
    <Button
      color="primary"
      type="text"
      disabled={!tenantId}
      loading={query.isFetching}
      onClick={() => void query.refetch()}
    >
      刷新
    </Button>
  );
  const stale = cached && (
    <Alert
      type="warning"
      showIcon
      title="刷新失败"
      description={'仍显示上次读取结果，更新时间 ' + stamp + '；本次刷新未成功。'}
      action={retry}
    />
  );
  const note =
    metric === 'cost' ? costTrendNote(summary ?? null, chartCurrency(summary ?? null)) : '';
  return (
    <ProPageContainer surface="admin">
      <div className="keeco-cost-stack">
        {detail === 'tokens' && summary ? (
          <TokenDetail
            range={range}
            summary={summary}
            refresh={refresh}
            onBack={() => update({ detail: null })}
            notice={stale}
          />
        ) : detail === 'missing' && summary ? (
          <MissingDetail
            range={range}
            summary={summary}
            unattributed={unknown}
            stamp={stamp ?? ''}
            refresh={refresh}
            onReread={() => void query.refetch()}
            onBack={() => update({ detail: null })}
            reading={query.isFetching}
            notice={stale}
          />
        ) : (
          <>
            <header className="keeco-cost-header">
              <h1>用量分析</h1>
              <div>
                {refresh}
                <Button
                  color="primary"
                  type="text"
                  disabled={!report}
                  onClick={() => setExporting(true)}
                >
                  导出
                </Button>
              </div>
            </header>
            <CostRangeFields range={range} billing={report?.billingPeriod} onChange={changeRange} />
            {stale}
            {!tenantId ? (
              <ContentState title="尚未选择企业" />
            ) : !report ? (
              query.error ? (
                <ContentState
                  title="用量读取失败"
                  description={query.error.message}
                  tone="error"
                  actions={retry}
                />
              ) : (
                <ContentState busy title="正在读取用量" />
              )
            ) : !summary ? (
              <ContentState title="此日期范围暂无调用记录" />
            ) : (
              <>
                <div className="keeco-cost-summary">
                  <div>
                    <span>Token 用量</span>
                    <ListItemButton
                      variant="cell"
                      className="keeco-cost-value"
                      aria-label="查看 Token 构成"
                      onClick={() => update({ detail: 'tokens' })}
                    >
                      <strong>{countLabel(summary.tokens)}</strong>
                    </ListItemButton>
                    <small>
                      输入 {countLabel(summary.input)} · 输出 {countLabel(summary.output)}
                      {summary.missingTokens ? '（部分）' : ''}
                    </small>
                  </div>
                  <div>
                    <span>费用</span>
                    <strong>{moneyLabel(summary)}</strong>
                    <small>
                      {summary.directBilling
                        ? '提供方直接结算 ' + summary.directBilling + ' 条 · '
                        : ''}
                      分币种汇总
                    </small>
                  </div>
                  <div>
                    <span>请求数</span>
                    <strong>{countLabel(summary.requests)}</strong>
                    <small>
                      成功 {countLabel(summary.success)} · 失败 {countLabel(summary.failure)}
                      {(summary.attempts ?? summary.requests) !== summary.requests
                        ? ` · 调用 ${countLabel(summary.attempts!)} 次`
                        : ''}
                    </small>
                  </div>
                </div>
                {(summary.missingCost > 0 ||
                  summary.missingTokens > 0 ||
                  (summary.missingRate ?? 0) > 0 ||
                  unknown > 0) && (
                  <div className="keeco-cost-notice">
                    <div>
                      <strong>当前统计尚不完整</strong>
                      <p>{gapSentence(summary, unknown)}</p>
                    </div>
                    <Button
                      color="primary"
                      type="text"
                      onClick={() => update({ detail: 'missing' })}
                    >
                      查看明细
                    </Button>
                  </div>
                )}
                <InlineTabs
                  tabBarStyle={{
                    marginBottom: 0,
                    height: 'calc(var(--keeco-space-8) + var(--keeco-space-2))'
                  }}
                  aria-label="趋势指标"
                  activeKey={metric}
                  items={metrics}
                  onChange={(key) => update({ metric: key })}
                />
                <CostTrend
                  report={report}
                  range={range}
                  metric={metric}
                  onDay={(date) => changeRange({ period: 'day', start: date, end: date })}
                />
                <InlineTabs
                  tabBarStyle={{
                    marginBottom: 0,
                    height: 'calc(var(--keeco-space-8) + var(--keeco-space-2))'
                  }}
                  aria-label="用量分布"
                  activeKey={distribution}
                  items={distributions}
                  onChange={(key) => update({ distribution: key })}
                />
                <ManagementList>
                  <DataTable<CostGroup>
                    className="keeco-management-list-table keeco-cost-table"
                    rowClassName="keeco-management-list-row"
                    sticky={false}
                    zebra={false}
                    rowKey={(row) => row.id ?? 'unattributed-row'}
                    dataSource={
                      distribution === 'key'
                        ? []
                        : distribution === 'agent'
                          ? report.byAgent
                          : report.byModel
                    }
                    pagination={{ pageSize: 20, hideOnSinglePage: true }}
                    scroll={{ x: 'max-content' }}
                    locale={{
                      emptyText:
                        distribution === 'key'
                          ? apiKeyUnavailable
                          : distribution === 'agent'
                            ? '此日期范围暂无智能体记录'
                            : '此日期范围暂无模型记录'
                    }}
                    columns={[
                      {
                        title:
                          distribution === 'agent'
                            ? '智能体'
                            : distribution === 'model'
                              ? '模型'
                              : 'API Key',
                        width: managementListColumnWidth(280),
                        render: (_, row) => {
                          const name =
                            row.label ??
                            row.id ??
                            (distribution === 'agent' ? '未归因智能体' : '未记录模型');
                          if (!row.id) return name;
                          return (
                            <Link
                              className="keeco-cost-object-link"
                              to={rebaseAdminHref(
                                gatewayRequestTracesPath(tenantId, {
                                  ...rangeBounds(range),
                                  ...(distribution === 'agent'
                                    ? { agentId: row.id }
                                    : { model: row.id })
                                }),
                                pathname
                              )}
                            >
                              {name}
                            </Link>
                          );
                        }
                      },
                      {
                        title: '请求数',
                        width: managementListColumnWidth(256),
                        render: (_, row) => countLabel(row.requests)
                      },
                      {
                        title: '输入 / 输出 Tokens',
                        width: managementListColumnWidth(192),
                        render: (_, row) => countLabel(row.input) + ' / ' + countLabel(row.output)
                      },
                      {
                        title: '总 Tokens',
                        width: managementListColumnWidth(240),
                        render: (_, row) =>
                          countLabel(row.tokens) +
                          (row.missingTokens && row.tokens !== null ? '（部分）' : '')
                      },
                      { title: '费用', render: (_, row) => moneyLabel(row) }
                    ]}
                  />
                </ManagementList>
                {note && <p className="keeco-cost-caption">{note}</p>}
              </>
            )}
          </>
        )}
        {exporting && report && (
          <CostReportExport
            tenantId={tenantId}
            initialRange={range}
            billing={report.billingPeriod}
            onClose={() => setExporting(false)}
          />
        )}
      </div>
    </ProPageContainer>
  );
}

function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="keeco-cost-facts">
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

function TokenDetail({
  range,
  summary,
  refresh,
  onBack,
  notice
}: {
  range: CostRange;
  summary: CostGroup;
  refresh: ReactNode;
  onBack: () => void;
  notice: ReactNode;
}) {
  return (
    <>
      <header className="keeco-cost-header">
        <h1>Token 构成</h1>
        <div>
          {refresh}
          <Button color="primary" type="text" onClick={onBack}>
            返回
          </Button>
        </div>
      </header>
      {notice}
      <Facts
        rows={[
          ['日期范围', range.start + ' — ' + range.end],
          ['输入 Tokens', countLabel(summary.input)],
          ['输出 Tokens', countLabel(summary.output)],
          ['总 Tokens', countLabel(summary.tokens) + (summary.missingTokens ? '（部分）' : '')]
        ]}
      />
      <h2>缓存明细</h2>
      <Facts
        rows={[
          ['隐式缓存命中', countLabel(summary.implicitRead)],
          ['显式缓存读取', countLabel(summary.explicitRead)],
          ['显式缓存创建', countLabel(summary.cacheWrite)]
        ]}
      />
      <p>缓存为独立细项，不将这些数字再次加到总 Tokens。</p>
    </>
  );
}

function MissingDetail({
  range,
  summary,
  unattributed,
  stamp,
  refresh,
  onReread,
  onBack,
  reading,
  notice
}: {
  range: CostRange;
  summary: CostGroup;
  unattributed: number;
  stamp: string;
  refresh: ReactNode;
  onReread: () => void;
  onBack: () => void;
  reading: boolean;
  notice: ReactNode;
}) {
  const period = periodOptions.find((item) => item.value === range.period)?.label ?? range.period;
  const currencies = summary.costs.map((item) => item.currency).join('、') || '未返回';
  const rows: [string, string][] = [
    ['日期范围', range.start + ' — ' + range.end],
    ['周期', period],
    ['币种', currencies],
    ['计量单位', 'Tokens；费用按原币种'],
    ['已知 Token', countLabel(summary.tokens) + (summary.missingTokens ? '（部分）' : '')],
    ['已知费用', moneyLabel(summary)]
  ];
  if (summary.missingCost) rows.push(['缺少费用', summary.missingCost + ' 次调用']);
  if (summary.missingTokens) rows.push(['缺少 Token', summary.missingTokens + ' 次调用']);
  if (summary.missingRate)
    rows.push([
      '缺少汇率',
      summary.missingRate +
        ' 次调用' +
        (summary.missingRateCurrencies?.length
          ? ' · ' + summary.missingRateCurrencies.join('、')
          : '')
    ]);
  rows.push(['未归因智能体', unattributed + ' 条请求'], ['本次读取', stamp]);
  return (
    <>
      <header className="keeco-cost-header">
        <h1>用量分析</h1>
        <div>{refresh}</div>
      </header>
      {notice}
      <div className="keeco-cost-notice">
        <div>
          <strong>当前统计尚不完整</strong>
          <p>{gapSentence(summary, unattributed)}</p>
        </div>
      </div>
      <Facts rows={rows} />
      <p>未归因请求保留在企业总量，不补成其他智能体的记录。</p>
      <div className="keeco-cost-actions">
        <Button color="primary" type="text" onClick={onBack}>
          返回
        </Button>
        <Button color="primary" type="text" loading={reading} onClick={onReread}>
          重新读取
        </Button>
      </div>
    </>
  );
}
