import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useContext, useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { useAdminRouteQuery } from '../../routing';
import { ProPageContainer } from '@keeco/components/advanced';
import { useTenantUsage, useUsersTable } from '@keeco/shared/hooks';
import { ConsoleHomeAnalysis } from '../shared/analysis/ConsoleHomeAnalysis';
import { hasPermission, useAuth } from '@keeco/shared/auth';
import '../shared/analysis/analysis.css';
import { AnalysisRangeToolbar } from '../shared/analysis/AnalysisRangeToolbar';
import { Button, ContentState } from '@keeco/components/basic';
import { Link } from 'react-router-dom';
import { ManagementToolbarContext } from '@keeco/shared/auth/ManagementScopeContext';
import {
  billingPeriodRange,
  type AnalysisRangeValue,
  getRecentDays,
  toUsageQueryParams
} from '../shared/analysis/analysisTimeRange';

export default function OverviewPage() {
  const { tid: routeTenantId } = useAdminRouteQuery();
  const { user } = useAuth();
  const tenantId = routeTenantId || user?.tenantId;
  const storageKey = `keeco.console-home.range:${user?.accountId || ''}:${tenantId || 'current'}`;
  const toolbar = useContext(ManagementToolbarContext);
  const stored = useMemo(() => readStoredRange(storageKey), [storageKey]);
  const [range, setRange] = useState<AnalysisRangeValue>(stored.range);
  const [billingActive, setBillingActive] = useState(stored.billing);
  const [loadedKey, setLoadedKey] = useState(storageKey);
  if (loadedKey !== storageKey) {
    const next = readStoredRange(storageKey);
    setLoadedKey(storageKey);
    setRange(next.range);
    setBillingActive(next.billing);
  }
  const usageParams = useMemo(
    () => toUsageQueryParams(range, billingActive ? 'billing' : undefined),
    [billingActive, range]
  );
  const usageQuery = useTenantUsage({
    ...usageParams,
    sections: 'totals,trend_basic,by_user,by_agent'
  });
  // Isolate the model ranking so a failed aggregation can be retried without dropping the totals.
  const modelQuery = useTenantUsage({ ...usageParams, sections: 'by_model' });
  const membersQuery = useUsersTable(
    { page: 1, pageSize: 1 },
    { enabled: hasPermission(user?.roles ?? [], 'workspace.access') }
  );

  useEffect(() => {
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({
          from: range[0].toISOString(),
          to: range[1].toISOString(),
          billing: billingActive
        })
      );
    } catch {
      /* Storage may be unavailable in private sessions. */
    }
  }, [billingActive, range, storageKey]);

  const usage = usageQuery.data && {
    ...usageQuery.data,
    byModel:
      modelQuery.error?.status === 401 || modelQuery.error?.status === 403
        ? undefined
        : modelQuery.data?.byModel
  };
  const retryUsage = () => void usageQuery.refetch();
  if (usageQuery.error?.status === 403 || usageQuery.error?.status === 401) {
    return (
      <ContentState
        title="无权访问当前企业"
        description="请切换到已授权企业，或返回应用。"
        actions={
          <>
            {toolbar && (
              <Button type="link" loading={toolbar.busy} onClick={() => void toolbar.leave()}>
                选择其他企业
              </Button>
            )}
            <Link to="/">返回应用</Link>
          </>
        }
      />
    );
  }

  const displayedRange = (billingActive && billingPeriodRange(usage?.billingPeriod)) || range;
  return (
    <ProPageContainer surface="admin" className="tenant-dashboard-page">
      <AnalysisRangeToolbar
        presentation="home"
        range={displayedRange}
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
      {usageQuery.error && (
        <StatusNotice as="div" tone="error" role="alert" className="keeco-home-feedback">
          <span>
            {usage
              ? `刷新失败，当前显示 ${dayjs(usageQuery.dataUpdatedAt).format('MM-DD HH:mm')} 的结果。`
              : '用量读取失败'}
          </span>
          <Button type="link" loading={usageQuery.isFetching} onClick={retryUsage}>
            重试
          </Button>
        </StatusNotice>
      )}
      <ConsoleHomeAnalysis
        range={displayedRange}
        period={billingActive ? 'billing' : undefined}
        loading={!usage && (usageQuery.isLoading || usageQuery.isFetching)}
        failed={Boolean(usageQuery.error && !usage)}
        usage={usage}
        memberCount={membersQuery.error ? undefined : membersQuery.data?.pagination?.total}
        modelStatus={{
          loading: modelQuery.isFetching,
          error: Boolean(modelQuery.error),
          retry: () => void modelQuery.refetch()
        }}
      />
    </ProPageContainer>
  );
}

function readStoredRange(key: string): { range: AnalysisRangeValue; billing: boolean } {
  const fallback = { range: getRecentDays(7), billing: false };
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { from?: string; to?: string; billing?: boolean };
    const from = parsed.from ? dayjs(parsed.from) : null;
    const to = parsed.to ? dayjs(parsed.to) : null;
    if (!from?.isValid() || !to?.isValid() || to.isBefore(from)) return fallback;
    return { range: [from, to], billing: parsed.billing === true };
  } catch {
    return fallback;
  }
}
