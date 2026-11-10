import { useMemo, useState } from 'react';
import { tenantRoute, useAdminRouteQuery } from '../../routing';
import { ProPageContainer } from '@keeco/components/advanced';
import type { ObservabilityHealthScore } from '@keeco/shared/api';
import { useObservabilitySummary, useTenantUsage } from '@keeco/shared/hooks';
import { AnalysisDashboard } from '../shared/analysis/AnalysisDashboard';
import { AnalysisRangeToolbar } from '../shared/analysis/AnalysisRangeToolbar';
import { PartialDataStrip } from '../shared/analysis/PartialDataStrip';
import { EnterpriseProfileCard } from './EnterpriseProfileCard';
import {
  createDefaultAnalysisRange,
  toUsageQueryParams
} from '../shared/analysis/analysisTimeRange';

export default function OverviewPage() {
  const { tid: tenantId } = useAdminRouteQuery();
  const [range, setRange] = useState(createDefaultAnalysisRange);
  const [billingActive, setBillingActive] = useState(false);
  const usageParams = useMemo(
    () => toUsageQueryParams(range, billingActive ? 'billing' : undefined),
    [billingActive, range]
  );
  const usageQuery = useTenantUsage(usageParams);
  const observabilityQuery = useObservabilitySummary('tenant');

  const usage = usageQuery.data;
  const summary = observabilityQuery.data;
  const health = summary?.healthScore ?? emptyHealthScore();
  const risksPath = tenantId ? tenantRoute(tenantId, 'risks') : '/';

  return (
    <ProPageContainer
      surface="admin"
      className="tenant-dashboard-page"
      extra={
        <AnalysisRangeToolbar
          range={range}
          billingActive={billingActive}
          billingPeriod={usage?.billingPeriod}
          onBillingSelect={(nextRange) => {
            setRange(nextRange);
            setBillingActive(true);
          }}
          onRangeChange={(nextRange) => {
            setRange(nextRange);
            setBillingActive(false);
          }}
        />
      }
    >
      <EnterpriseProfileCard />
      <PartialDataStrip
        usageError={usageQuery.error}
        observabilityError={observabilityQuery.error}
        onRetryObservability={() => void observabilityQuery.refetch()}
        onRetryUsage={() => void usageQuery.refetch()}
      />

      <AnalysisDashboard
        scope="tenant"
        range={range}
        period={billingActive ? 'billing' : undefined}
        risksPath={risksPath}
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
