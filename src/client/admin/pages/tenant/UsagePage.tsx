import { useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  ContentState,
  InlineTabs,
  ListItemButton,
  Modal
} from '@keeco/components/basic';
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
  countLabel,
  fetchCostReport,
  moneyLabel,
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
  const [dialog, setDialog] = useState<'tokens' | 'export' | 'missing' | null>(null);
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
  const update = (fields: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(fields)) next.set(key, value);
        return next;
      },
      { replace: true }
    );
  const changeRange = (next: CostRange) => update({ ...next });
  const retry = (
    <Button type="text" loading={query.isFetching} onClick={() => void query.refetch()}>
      重试
    </Button>
  );
  const cached = Boolean(report && query.error);
  const stamp = report && new Date(report.generatedAt).toLocaleString('zh-CN', { hour12: false });
  return (
    <ProPageContainer surface="admin">
      <div className="keeco-cost-stack">
        <header className="keeco-cost-header">
          <h1>用量分析</h1>
          <div>
            <Button
              color="primary"
              disabled={!tenantId}
              loading={query.isFetching}
              onClick={() => void query.refetch()}
            >
              刷新
            </Button>
            <Button color="primary" disabled={!report} onClick={() => setDialog('export')}>
              导出
            </Button>
          </div>
        </header>
        <CostRangeFields range={range} billing={report?.billingPeriod} onChange={changeRange} />
        {cached && (
          <Alert
            type="warning"
            showIcon
            title="刷新失败"
            description={'仍显示上次读取结果，更新时间 ' + stamp + '。'}
            action={retry}
          />
        )}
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
                  onClick={() => setDialog('tokens')}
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
                </small>
              </div>
            </div>
            {(summary.missingCost > 0 || summary.missingTokens > 0 || unknown > 0) && (
              <div className="keeco-cost-notice">
                <span>
                  {summary.missingCost || summary.missingTokens
                    ? '当前统计尚不完整'
                    : '部分请求未归因智能体'}{' '}
                  ·{' '}
                  {summary.missingCost
                    ? summary.missingCost + ' 条费用未返回'
                    : summary.missingTokens
                      ? summary.missingTokens + ' 条 Token 未返回'
                      : unknown + ' 条未归因'}
                </span>
                <Button color="primary" onClick={() => setDialog('missing')}>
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
            {distribution === 'key' ? (
              <ContentState title="API Key 归因不可用" description={apiKeyUnavailable} />
            ) : (
              <ManagementList>
                <DataTable<CostGroup>
                  className="keeco-management-list-table keeco-cost-table"
                  rowClassName="keeco-management-list-row"
                  sticky={false}
                  zebra={false}
                  rowKey={(row) => row.id ?? 'unattributed-row'}
                  dataSource={distribution === 'agent' ? report.byAgent : report.byModel}
                  pagination={{ pageSize: 20, hideOnSinglePage: true }}
                  scroll={{ x: 'max-content' }}
                  columns={[
                    {
                      title: distribution === 'agent' ? '智能体' : '模型',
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
            )}
          </>
        )}
        {dialog === 'tokens' && summary && (
          <Modal
            open
            overlaySize="standard"
            title="Token 构成"
            footer={null}
            onCancel={() => setDialog(null)}
          >
            <dl className="keeco-cost-facts">
              <dt>日期范围</dt>
              <dd>
                {range.start} — {range.end}
              </dd>
              <dt>输入 Tokens</dt>
              <dd>{countLabel(summary.input)}</dd>
              <dt>输出 Tokens</dt>
              <dd>{countLabel(summary.output)}</dd>
              <dt>总 Tokens</dt>
              <dd>{countLabel(summary.tokens)}</dd>
            </dl>
            <h2>缓存明细</h2>
            <dl className="keeco-cost-facts">
              <dt>隐式缓存命中</dt>
              <dd>{countLabel(summary.implicitRead)}</dd>
              <dt>显式缓存读取</dt>
              <dd>{countLabel(summary.explicitRead)}</dd>
              <dt>显式缓存创建</dt>
              <dd>{countLabel(summary.cacheWrite)}</dd>
            </dl>
            <p>缓存为独立细项，不重复计入总 Tokens。</p>
          </Modal>
        )}
        {dialog === 'missing' && summary && (
          <Modal
            open
            overlaySize="standard"
            title="计量与归因缺失"
            footer={null}
            onCancel={() => setDialog(null)}
          >
            <dl className="keeco-cost-facts">
              <dt>已知费用</dt>
              <dd>{moneyLabel(summary)}</dd>
              <dt>缺少费用</dt>
              <dd>{summary.missingCost} 条请求</dd>
              <dt>缺少 Token</dt>
              <dd>{summary.missingTokens} 条请求</dd>
              <dt>未归因智能体</dt>
              <dd>{unknown} 条请求</dd>
              <dt>本次读取</dt>
              <dd>{stamp}</dd>
            </dl>
            <p>未归因请求保留在企业总量中。</p>
            <Button loading={query.isFetching} onClick={() => void query.refetch()}>
              重新读取
            </Button>
          </Modal>
        )}
        {dialog === 'export' && report && (
          <CostReportExport
            tenantId={tenantId}
            initialRange={range}
            billing={report.billingPeriod}
            onClose={() => setDialog(null)}
          />
        )}
      </div>
    </ProPageContainer>
  );
}
