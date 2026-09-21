import { Card, Space } from 'antd';
import { useCallback, useMemo } from 'react';
import { usageApi, type UsageQueryParams } from '@tlaic/shared/api';
import { usePlatformUsage } from '@tlaic/shared/hooks';
import { UsageInsightBoard } from '@tlaic/shared/ui';
import {
  PLATFORM_USAGE_INSIGHT_SECTIONS,
  normalizeUsageInsightTrend,
  sortUsageBreakdowns,
  usageTotalsToInsightSummary,
  usePlatformUsageInsightExport,
  useUsageInsightControls
} from '../shared/UsageInsightHelpers';
import '../shared/UsageQuotaPages.css';

export default function PlatformUsagePage() {
  const insight = useUsageInsightControls('tokens', PLATFORM_USAGE_INSIGHT_SECTIONS, 'week');
  const insightQuery = usePlatformUsage(insight.queryParams, {
    retry: false,
    staleTime: 60_000
  });

  const trend = useMemo(
    () => normalizeUsageInsightTrend(insightQuery.data?.trend, insight.period, insight.anchorDate),
    [insight.anchorDate, insight.period, insightQuery.data?.trend]
  );
  const summary = useMemo(
    () => usageTotalsToInsightSummary(insightQuery.data?.totals, trend),
    [insightQuery.data?.totals, trend]
  );
  const tenantBreakdown = useMemo(
    () => sortUsageBreakdowns(insightQuery.data?.byTenant),
    [insightQuery.data?.byTenant]
  );
  const providerBreakdown = useMemo(
    () => sortUsageBreakdowns(insightQuery.data?.byProvider),
    [insightQuery.data?.byProvider]
  );
  const apiKeyBreakdown = useMemo(
    () => sortUsageBreakdowns(insightQuery.data?.byApiKey),
    [insightQuery.data?.byApiKey]
  );

  const fetchStatistics = useCallback(
    (params: UsageQueryParams) => usageApi.platformStatistics(params),
    []
  );
  const fetchExportInsight = usePlatformUsageInsightExport(
    fetchStatistics,
    PLATFORM_USAGE_INSIGHT_SECTIONS
  );

  const loading = insightQuery.isLoading && !insightQuery.data;

  return (
    <Space
      className="usage-quota-page admin-ui-page platform-usage-page"
      orientation="vertical"
      size="middle"
      style={{ width: '100%' }}
    >
      <Card className="panel platform-usage-insight-panel" title="平台用量分析">
        <UsageInsightBoard
          subject={{
            scope: 'platform',
            type: 'platform',
            name: '全平台',
            detail: '平台维度'
          }}
          summary={summary}
          trend={trend}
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
          breakdown={tenantBreakdown}
          breakdownTitle="租户分布"
          breakdownLoading={loading}
          breakdownError={insightQuery.error ?? null}
          breakdownEmptyDescription="暂无租户调用分布"
          onBreakdownRetry={() => void insightQuery.refetch()}
          modelBreakdown={providerBreakdown}
          modelBreakdownTitle="供应商用量"
          modelBreakdownLoading={loading}
          modelBreakdownError={insightQuery.error ?? null}
          modelBreakdownEmptyDescription="暂无供应商调用数据"
          onModelBreakdownRetry={() => void insightQuery.refetch()}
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
