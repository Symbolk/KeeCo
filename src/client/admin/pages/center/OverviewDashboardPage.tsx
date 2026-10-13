import { useMemo, useState } from 'react';
import { ProPageContainer } from '@keeco/components/advanced';
import type { ObservabilityHealthScore } from '@keeco/shared/api';
import { useObservabilitySummary, usePlatformUsage } from '@keeco/shared/hooks';
import { AnalysisDashboard } from '../shared/analysis/AnalysisDashboard';
import { AnalysisRangeToolbar } from '../shared/analysis/AnalysisRangeToolbar';
import { PartialDataStrip } from '../shared/analysis/PartialDataStrip';
import {
  createDefaultAnalysisRange,
  toUsageQueryParams
} from '../shared/analysis/analysisTimeRange';

export default function OverviewDashboardPage() {
  const [range, setRange] = useState(createDefaultAnalysisRange);
  const usageParams = useMemo(() => toUsageQueryParams(range), [range]);
  const usageQuery = usePlatformUsage(usageParams);
  const observabilityQuery = useObservabilitySummary('platform');

  const usage = usageQuery.data;
  const summary = observabilityQuery.data;
  const health = summary?.healthScore ?? emptyHealthScore();

  return (
    <ProPageContainer
      surface="admin"
      className="center-overview-page"
      extra={<AnalysisRangeToolbar range={range} onRangeChange={setRange} />}
    >
      <PartialDataStrip
        usageError={usageQuery.error}
        observabilityError={observabilityQuery.error}
        onRetryObservability={() => void observabilityQuery.refetch()}
        onRetryUsage={() => void usageQuery.refetch()}
      />

      <AnalysisDashboard
        scope="platform"
        range={range}
        risksPath="/center/risks"
        loading={observabilityQuery.isLoading && !summary}
        usageLoading={usageQuery.isLoading || usageQuery.isFetching}
        usage={usage}
        summary={summary}
        health={health}
      />
    </ProPageContainer>
  );
}

function emptyHealthScore(): ObservabilityHealthScore {
  return {
    score: 0,
    label: 'unknown',
    tone: 'orange',
    reasons: ['missingSummary'],
    source: 'frontend_empty_state'
  };
}
