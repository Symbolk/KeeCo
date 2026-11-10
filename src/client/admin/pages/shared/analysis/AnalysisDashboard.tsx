import { Alert, Button } from '@keeco/components/basic';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  ObservabilityHealthScore,
  ObservabilitySummary,
  UsageSummary
} from '@keeco/shared/api';
import type { AnalysisScope, AnalysisTrendMetric, TrendChartType } from './analysisMetrics';
import { resolveTrendChartMode } from './analysisMetrics';
import {
  type AnalysisRangeValue,
  type AnalysisSpecialPeriod,
  analysisTrendInterval
} from './analysisTimeRange';
import { ActiveUsersInsightPanel } from './ActiveUsersInsightPanel';
import { AgentInsightPanel } from './AgentInsightPanel';
import { BreakdownInsightRow } from './BreakdownInsightRow';
import { IntroduceRow } from './IntroduceRow';
import { UsageTrendRankCard } from './UsageTrendRankCard';
import './analysis.css';

export function AnalysisDashboard({
  scope,
  range,
  period,
  risksPath,
  loading,
  usageLoading,
  usage,
  summary,
  health,
  layout = 'full'
}: {
  scope: AnalysisScope;
  range: AnalysisRangeValue;
  period?: AnalysisSpecialPeriod;
  risksPath: string;
  loading?: boolean;
  usageLoading?: boolean;
  usage?: UsageSummary;
  summary?: ObservabilitySummary;
  health: ObservabilityHealthScore;
  layout?: 'full' | 'home';
}) {
  const navigate = useNavigate();
  const [metric, setMetric] = useState<AnalysisTrendMetric>('requests');
  const [chartTypes, setChartTypes] = useState<TrendChartType[]>(['column']);
  const interval = analysisTrendInterval(range, period);
  const riskCount = summary?.riskTodos.length ?? 0;
  const trendChartMode = resolveTrendChartMode(chartTypes);

  const home = layout === 'home';

  return (
    <div className="analysis-dashboard">
      {!home && riskCount > 0 ? (
        <Alert
          className="analysis-risk-banner"
          showIcon
          type="warning"
          title={`当前有 ${riskCount} 项风险待办`}
          action={
            <Button size="small" type="link" onClick={() => navigate(risksPath)}>
              查看风险工作台
            </Button>
          }
        />
      ) : null}

      <IntroduceRow
        scope={scope}
        range={range}
        period={period}
        loading={loading || usageLoading}
        usage={usage}
        summary={summary}
        health={health}
      />

      <UsageTrendRankCard
        scope={scope}
        loading={usageLoading}
        usage={usage}
        metric={metric}
        interval={interval}
        range={range}
        chartTypes={chartTypes}
        onChartTypesChange={setChartTypes}
        onMetricChange={setMetric}
      />

      <ActiveUsersInsightPanel
        range={range}
        period={period}
        loading={usageLoading}
        usage={usage}
        chartMode={trendChartMode}
      />

      <AgentInsightPanel
        range={range}
        period={period}
        loading={usageLoading}
        usage={usage}
        metric={metric}
      />

      {!home ? <BreakdownInsightRow loading={usageLoading} usage={usage} metric={metric} /> : null}
    </div>
  );
}
