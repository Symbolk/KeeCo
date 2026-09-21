import { Card, Space } from 'antd';
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { usageApi, type UsageBreakdown, type UsageQueryParams } from '@tlaic/shared/api';
import { useTenantUsage } from '@tlaic/shared/hooks';
import { UsageInsightBoard } from '@tlaic/shared/ui';
import {
  TENANT_USAGE_INSIGHT_SECTIONS,
  agentBreakdownFromSummary,
  normalizeUsageInsightTrend,
  sortUsageBreakdowns,
  usageTotalsToInsightSummary,
  useTenantUsageInsightExport,
  useUsageInsightControls
} from '../shared/UsageInsightHelpers';
import { gatewayRequestTracesPath } from './gatewayRequestNavigation';
import '../shared/UsageQuotaPages.css';
import { useAdminRouteQuery } from '../../routing';

export default function UsagePage() {
  const navigate = useNavigate();
  const { tid: tenantId } = useAdminRouteQuery();
  const insight = useUsageInsightControls('tokens', TENANT_USAGE_INSIGHT_SECTIONS, 'week');
  const insightQuery = useTenantUsage(insight.queryParams, {
    retry: false,
    staleTime: 60_000
  });

  const trend = useMemo(
    () =>
      normalizeUsageInsightTrend(
        insightQuery.data?.trend,
        insight.period,
        insight.anchorDate,
        insightQuery.data?.billingPeriod
      ),
    [insight.anchorDate, insight.period, insightQuery.data?.billingPeriod, insightQuery.data?.trend]
  );
  const summary = useMemo(
    () => usageTotalsToInsightSummary(insightQuery.data?.totals, trend),
    [insightQuery.data?.totals, trend]
  );
  const agentBreakdown = useMemo(
    () => agentBreakdownFromSummary(insightQuery.data),
    [insightQuery.data]
  );
  const modelBreakdown = useMemo(
    () => sortUsageBreakdowns(insightQuery.data?.byModel),
    [insightQuery.data?.byModel]
  );
  const apiKeyBreakdown = useMemo(
    () => sortUsageBreakdowns(insightQuery.data?.byApiKey),
    [insightQuery.data?.byApiKey]
  );

  const fetchStatistics = useCallback(
    (params: UsageQueryParams) => usageApi.tenantStatistics(params),
    []
  );
  const fetchExportInsight = useTenantUsageInsightExport(
    fetchStatistics,
    TENANT_USAGE_INSIGHT_SECTIONS
  );

  const openAgentRequests = useCallback(
    (item: UsageBreakdown) => {
      const agentId = item.id?.trim();
      if (!agentId || !tenantId) return;
      navigate(gatewayRequestTracesPath(tenantId, { agentId }));
    },
    [navigate, tenantId]
  );

  const openModelRequests = useCallback(
    (item: UsageBreakdown) => {
      const q = item.id?.trim() || item.label?.trim();
      if (!q || !tenantId) return;
      navigate(gatewayRequestTracesPath(tenantId, { q }));
    },
    [navigate, tenantId]
  );

  const loading = insightQuery.isLoading && !insightQuery.data;

  return (
    <Space
      className="usage-quota-page admin-ui-page tenant-usage-page"
      orientation="vertical"
      size="middle"
      style={{ width: '100%' }}
    >
      <Card className="panel tenant-usage-insight-panel" title="用量分析">
        <UsageInsightBoard
          subject={{
            scope: 'tenant',
            type: 'tenant',
            id: tenantId || undefined,
            name: '本租户',
            detail: '租户维度'
          }}
          summary={summary}
          trend={trend}
          billingPeriod={insightQuery.data?.billingPeriod}
          activeMetric={insight.activeMetric}
          onMetricChange={insight.setActiveMetric}
          period={insight.period}
          anchorDate={insight.anchorDate}
          onPeriodChange={insight.setPeriod}
          onAnchorDateChange={insight.setAnchorDate}
          isLoading={loading}
          error={insightQuery.error ?? null}
          onRetry={() => void insightQuery.refetch()}
          chartType="bar"
          breakdown={agentBreakdown}
          breakdownTitle="智能体分布"
          breakdownLoading={loading}
          breakdownError={insightQuery.error ?? null}
          breakdownEmptyDescription="暂无智能体调用分布"
          onBreakdownRetry={() => void insightQuery.refetch()}
          onBreakdownItemClick={openAgentRequests}
          modelBreakdown={modelBreakdown}
          modelBreakdownTitle="模型用量"
          modelBreakdownLoading={loading}
          modelBreakdownError={insightQuery.error ?? null}
          modelBreakdownEmptyDescription="暂无模型调用数据"
          onModelBreakdownRetry={() => void insightQuery.refetch()}
          onModelBreakdownItemClick={openModelRequests}
          apiKeyBreakdown={apiKeyBreakdown}
          apiKeyBreakdownTitle="API Key 用量"
          apiKeyBreakdownLoading={loading}
          apiKeyBreakdownError={insightQuery.error ?? null}
          apiKeyBreakdownEmptyDescription="暂无 API Key 调用数据"
          onApiKeyBreakdownRetry={() => void insightQuery.refetch()}
          fetchExportInsight={fetchExportInsight}
          height={292}
        />
      </Card>
    </Space>
  );
}
