import ProfileDevicesSection from './ProfileDevicesSection';
import { Alert, App, Button, Progress, Skeleton, Spin } from '@keeco/components/basic';
import type { TableProps } from '@keeco/components/basic';
import {
  Bot,
  ChevronRight,
  Copy,
  Home,
  KeyRound,
  LineChart,
  Mail,
  ReceiptText,
  Server,
  ShieldCheck,
  Users,
  WalletCards
} from 'lucide-react';
import { Suspense, lazy, useCallback, useMemo, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  usageApi,
  type UsageBillingPeriod,
  type UsageBreakdown,
  type UsageQueryParams
} from '@keeco/shared/api';
import {
  EMPTY_CACHE_TOKEN_BUCKETS,
  formatCost,
  formatCostByCurrency,
  formatTokens,
  percentLabel,
  resolveCacheTokenBuckets
} from '@keeco/shared/domain';
import { useSelfProfile, useSelfQuota, useSelfUsage } from '@keeco/shared/hooks';
import { auroraTokens } from '@keeco/shared/theme';
import { NameAvatar, QueryState } from '@keeco/components/basic';
import {
  DataTable,
  UsageInsightBoard,
  buildUsageCallVolumeQueryParams,
  normalizeUsageCallVolumeTrend,
  useUsageInsightControls,
  type UsageCallVolumePeriod,
  type UsageInsightMetric,
  type UsageInsightExportPayload
} from '@keeco/components/advanced';
import { ProPageContainer } from '@keeco/components/advanced';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import PlatformFeedback from '../components/PlatformFeedback';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import {
  AppUsageBreakdownChart,
  AppUsageMetricTrendChart,
  AppUsageTrendChart
} from './AppUsageCharts';
import ProfileAPIKeysSection from './ProfileAPIKeysSection';

const MaasPage = lazy(() => import('./MaasPage'));

type IconComponent = ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>;
type ProfileSection = 'overview' | 'token' | 'billing' | 'model-access' | 'api-keys' | 'devices';

interface NavItem {
  key: ProfileSection;
  label: string;
  icon: IconComponent;
  to: string;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

interface BillingDetailRow {
  key: string;
  label: string;
  period: string;
  requestCount: number;
  promptTokens: number;
  completionTokens: number;
  implicitCacheHitTokens: number;
  explicitCacheReadTokens: number;
  explicitCacheCreateTokens: number;
  totalTokens: number;
  cost: string;
}

const sideNavItems: NavItem[] = [
  { key: 'overview', label: '概览', icon: Home, to: '/profile' },
  { key: 'token', label: 'Token 用量', icon: LineChart, to: '/profile/token' },
  { key: 'billing', label: '费用账单', icon: ReceiptText, to: '/profile/billing' },
  { key: 'model-access', label: '模型接入', icon: Server, to: '/profile/model-access' },
  { key: 'api-keys', label: 'API Keys', icon: KeyRound, to: '/profile/api-keys' },
  { key: 'devices', label: '登录设备', icon: ShieldCheck, to: '/profile/devices' }
];

const sideNavGroups: NavGroup[] = [
  {
    title: '个人中心',
    items: sideNavItems.slice(0, 1)
  },
  {
    title: '资源与额度',
    items: sideNavItems.slice(1, 4)
  },
  {
    title: '账户与治理',
    items: sideNavItems.slice(4)
  }
];

function resolveProfileSection(pathname: string): ProfileSection {
  const routeItem = sideNavItems.find(
    (item) => item.to !== '/profile' && pathname.startsWith(item.to)
  );
  return routeItem?.key ?? 'overview';
}

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const PROFILE_USAGE_SUMMARY_SECTIONS = 'totals';
const PROFILE_USAGE_DETAIL_SECTIONS = 'totals,trend_basic,by_agent,by_instance';
/** 概览洞察：趋势与分布共用同一日期范围，避免指标/图表/分布口径不一致。 */
const PROFILE_USAGE_INSIGHT_SECTIONS =
  'totals,trend_basic,by_agent,by_instance,by_model,by_api_key';

export default function ProfilePage() {
  const embedded = useDesktopWindow()?.embedded === true;
  const location = useLocation();
  const { message } = App.useApp();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const usageMonth = currentMonth();
  const currentSection = resolveProfileSection(location.pathname);
  const isOverviewSection = currentSection === 'overview';
  const needsDetailUsage = currentSection === 'token' || currentSection === 'billing';
  const profile = useSelfProfile({ enabled: signedIn });
  const quota = useSelfQuota(undefined, { enabled: signedIn });
  const usageSummaryParams = useMemo<UsageQueryParams>(
    () => ({ period: 'billing', sections: PROFILE_USAGE_SUMMARY_SECTIONS }),
    []
  );
  const usageDetailParams = useMemo<UsageQueryParams>(
    () => ({ period: 'billing', sections: PROFILE_USAGE_DETAIL_SECTIONS }),
    []
  );
  const usageSummaryQuery = useSelfUsage(usageSummaryParams, {
    enabled: signedIn,
    retry: false,
    staleTime: 60_000
  });
  const usageDetailQuery = useSelfUsage(usageDetailParams, {
    enabled: signedIn && needsDetailUsage,
    retry: false,
    staleTime: 60_000
  });
  const {
    activeMetric: usageInsightMetric,
    setActiveMetric: setUsageInsightMetric,
    period: callVolumePeriod,
    setPeriod: setCallVolumePeriod,
    anchorDate: callVolumeAnchorDate,
    setAnchorDate: setCallVolumeAnchorDate,
    queryParams: callVolumeQueryParams
  } = useUsageInsightControls('tokens', PROFILE_USAGE_INSIGHT_SECTIONS, 'month');
  const callVolumeQuery = useSelfUsage(callVolumeQueryParams, {
    enabled: signedIn && isOverviewSection,
    retry: false,
    staleTime: 60_000
  });
  const callVolumeTrend = useMemo(
    () =>
      normalizeUsageCallVolumeTrend(
        callVolumeQuery.data?.trend,
        callVolumePeriod,
        callVolumeAnchorDate,
        callVolumeQuery.data?.billingPeriod
      ),
    [
      callVolumeAnchorDate,
      callVolumePeriod,
      callVolumeQuery.data?.billingPeriod,
      callVolumeQuery.data?.trend
    ]
  );
  const billingColumns = useMemo<TableProps<BillingDetailRow>['columns']>(
    () => [
      {
        title: '智能体',
        dataIndex: 'label',
        key: 'label',
        width: 220,
        render: (value: string) => <strong>{value}</strong>
      },
      {
        title: '账期',
        dataIndex: 'period',
        key: 'period',
        width: 120
      },
      {
        title: '请求数',
        dataIndex: 'requestCount',
        key: 'requestCount',
        width: 100,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => value.toLocaleString('zh-CN')
      },
      {
        title: '输入 Token',
        dataIndex: 'promptTokens',
        key: 'promptTokens',
        width: 120,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => formatTokens(value)
      },
      {
        title: '输出 Token',
        dataIndex: 'completionTokens',
        key: 'completionTokens',
        width: 120,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => formatTokens(value)
      },
      {
        title: '隐式缓存命中',
        dataIndex: 'implicitCacheHitTokens',
        key: 'implicitCacheHitTokens',
        width: 110,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => formatTokens(value)
      },
      {
        title: '显式缓存读取',
        dataIndex: 'explicitCacheReadTokens',
        key: 'explicitCacheReadTokens',
        width: 110,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => formatTokens(value)
      },
      {
        title: '显式缓存创建',
        dataIndex: 'explicitCacheCreateTokens',
        key: 'explicitCacheCreateTokens',
        width: 110,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => formatTokens(value)
      },
      {
        title: '合计 Token',
        dataIndex: 'totalTokens',
        key: 'totalTokens',
        width: 120,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => formatTokens(value)
      },
      {
        title: '费用',
        dataIndex: 'cost',
        key: 'cost',
        width: 140,
        align: 'right',
        className: 'profile-number-cell profile-cost-cell'
      }
    ],
    []
  );
  const fetchExportInsight = useCallback(
    async (period: UsageCallVolumePeriod, date: Date): Promise<UsageInsightExportPayload> => {
      const params = buildUsageCallVolumeQueryParams(
        period,
        date,
        undefined,
        PROFILE_USAGE_INSIGHT_SECTIONS
      );
      const data = await usageApi.selfStatistics(params);
      const trend = normalizeUsageCallVolumeTrend(data.trend, period, date, data.billingPeriod);
      const summary = {
        requestCount: trend.reduce((sum, point) => sum + point.requestCount, 0),
        promptTokens: trend.reduce((sum, point) => sum + point.promptTokens, 0),
        completionTokens: trend.reduce((sum, point) => sum + point.completionTokens, 0),
        totalTokens: trend.reduce((sum, point) => sum + point.totalTokens, 0),
        ...trend.reduce(
          (acc, point) => {
            const buckets = resolveCacheTokenBuckets(point);
            return {
              cachedTokens: acc.cachedTokens + buckets.cachedTokens,
              implicitCacheHitTokens: acc.implicitCacheHitTokens + buckets.implicitCacheHitTokens,
              explicitCacheReadTokens:
                acc.explicitCacheReadTokens + buckets.explicitCacheReadTokens,
              explicitCacheCreateTokens:
                acc.explicitCacheCreateTokens + buckets.explicitCacheCreateTokens
            };
          },
          { ...EMPTY_CACHE_TOKEN_BUCKETS }
        ),
        costCents: trend.reduce((sum, point) => sum + point.costCents, 0),
        costByCurrency: data.totals?.costByCurrency,
        successCount: trend.reduce((sum, point) => sum + point.successCount, 0),
        failureCount: trend.reduce((sum, point) => sum + point.failureCount, 0)
      };
      const agentSource =
        data.byAgent && data.byAgent.length > 0 ? data.byAgent : (data.byInstance ?? []);
      return {
        summary,
        trend,
        billingPeriod: data.billingPeriod,
        breakdown: [...agentSource].sort((a, b) => b.totalTokens - a.totalTokens),
        modelBreakdown: [...(data.byModel ?? [])].sort(
          (a, b) => b.requestCount - a.requestCount || b.totalTokens - a.totalTokens
        ),
        apiKeyBreakdown: [...(data.byApiKey ?? [])].sort(
          (a, b) => b.requestCount - a.requestCount || b.totalTokens - a.totalTokens
        )
      };
    },
    []
  );

  const retryBootstrapQueries = () => {
    void profile.refetch();
    void quota.refetch();
    void usageSummaryQuery.refetch();
    if (needsDetailUsage) void usageDetailQuery.refetch();
    if (isOverviewSection) void callVolumeQuery.refetch();
  };

  const bootstrapping = profile.isLoading || quota.isLoading || usageSummaryQuery.isLoading;

  if (!signedIn) {
    return (
      <ProPageContainer>
        <GuestAccessEmpty description={t('auth.profileAfterLogin')} />
      </ProPageContainer>
    );
  }

  if (bootstrapping || profile.error || !profile.data) {
    return (
      <ProPageContainer>
        <main className="profile-query-state" aria-label="个人中心状态">
          <QueryState
            isLoading={bootstrapping}
            error={profile.error ?? null}
            data={profile.data}
            isEmpty={(data) => !data}
            emptyDescription="暂无个人资料"
            onRetry={retryBootstrapQueries}
            skeleton={
              <div className="profile-loading-skeleton">
                <Skeleton active paragraph={{ rows: 6 }} />
              </div>
            }
          >
            {() => null}
          </QueryState>
        </main>
      </ProPageContainer>
    );
  }

  const user = profile.data;
  const userQuota = quota.data;
  const usageSummary = usageDetailQuery.data ?? usageSummaryQuery.data;
  const usagePeriodKey = usageSummary?.billingPeriod?.key ?? usageMonth;
  const usageDetail = usageDetailQuery.data;
  const overviewInsightUsage = callVolumeQuery.data;
  const breakdownUsage = needsDetailUsage ? usageDetailQuery.data : overviewInsightUsage;
  const usageUnavailable = Boolean(usageSummaryQuery.error) && !usageSummaryQuery.data;
  const detailUsageUnavailable = Boolean(usageDetailQuery.error) && !usageDetailQuery.data;
  const breakdownUsageUnavailable = needsDetailUsage
    ? detailUsageUnavailable
    : Boolean(callVolumeQuery.error) && !callVolumeQuery.data;
  const overviewBreakdownLoading =
    isOverviewSection && callVolumeQuery.isLoading && !callVolumeQuery.data;
  const usedTokens = userQuota?.usedTokens ?? usageSummary?.totals.totalTokens ?? 0;
  const usedCostCents = userQuota?.usedCostCents ?? usageSummary?.totals.costCents ?? 0;
  const tokenLimit = userQuota?.tokenLimit ?? 0;
  const costLimit = userQuota?.costLimitCents ?? 0;
  const tokenPercent = percentOf(usedTokens, tokenLimit);
  const costPercent = percentOf(usedCostCents, costLimit);
  const tokenQuotaDetail =
    tokenLimit > 0 ? `额度已用 ${percentLabel(tokenPercent)}` : '未设置 Token 上限';
  const costQuotaDetail =
    costLimit > 0 ? `费用额度已用 ${percentLabel(costPercent)}` : '未设置费用上限';
  const usageTrend = (usageDetail?.trend ?? []).slice(-14);
  const costRemainingCents = costLimit > 0 ? Math.max(0, costLimit - usedCostCents) : undefined;
  const monthlyRequestCount = usageSummary?.totals.requestCount ?? 0;
  const monthlyRequestCountText = usageUnavailable
    ? '—'
    : monthlyRequestCount.toLocaleString('zh-CN');
  const requestCountDetail = usageUnavailable
    ? '用量加载失败'
    : monthlyRequestCount > 0
      ? '本结算周期累计'
      : '暂无请求';
  const averageCostCents =
    monthlyRequestCount > 0 ? Math.round(usedCostCents / monthlyRequestCount) : 0;
  const averageCostLabel = usageUnavailable
    ? '—'
    : monthlyRequestCount > 0
      ? formatCost(averageCostCents)
      : '￥0.00';
  const agentBreakdownSource =
    breakdownUsage?.byAgent && breakdownUsage.byAgent.length > 0
      ? breakdownUsage.byAgent
      : (breakdownUsage?.byInstance ?? []);
  const agentBreakdown = [...agentBreakdownSource].sort((a, b) => b.totalTokens - a.totalTokens);
  const modelBreakdown = [...(overviewInsightUsage?.byModel ?? [])].sort(
    (a, b) => b.requestCount - a.requestCount || b.totalTokens - a.totalTokens
  );
  const apiKeyBreakdown = [...(overviewInsightUsage?.byApiKey ?? [])].sort(
    (a, b) => b.requestCount - a.requestCount || b.totalTokens - a.totalTokens
  );
  const billingDetailRows = buildBillingDetailRows(
    agentBreakdown,
    usagePeriodKey,
    usageSummary?.billingPeriod
  );
  const displayName = user?.displayName || user?.email || '成员';
  const roleText = formatRoles(user?.roles);
  const profileId = user?.id ? compactId(user.id) : '未分配';
  const teamLabel = resolveTeamPathLabel(user);
  const agentCountText = breakdownUsageUnavailable
    ? '—'
    : overviewBreakdownLoading
      ? '加载中'
      : agentBreakdown.length > 0
        ? `${agentBreakdown.length} 个`
        : '暂无调用';
  const topAgent =
    agentBreakdown[0]?.label ?? (overviewBreakdownLoading ? '正在分析调用分布' : '暂无智能体调用');
  const usageInsightTotals = overviewInsightUsage?.totals;
  const usageInsightTrendLoaded = Boolean(callVolumeQuery.data);
  const usageInsightSuccessCount = callVolumeTrend.reduce(
    (sum, point) => sum + point.successCount,
    0
  );
  const usageInsightFailureCount = callVolumeTrend.reduce(
    (sum, point) => sum + point.failureCount,
    0
  );
  const usageInsightSummary = {
    requestCount: usageInsightTotals?.requestCount ?? 0,
    promptTokens: usageInsightTotals?.promptTokens ?? 0,
    completionTokens: usageInsightTotals?.completionTokens ?? 0,
    totalTokens: usageInsightTotals?.totalTokens ?? 0,
    ...resolveCacheTokenBuckets(usageInsightTotals),
    costCents: usageInsightTotals?.costCents ?? 0,
    costByCurrency: usageInsightTotals?.costByCurrency,
    successCount: usageInsightTrendLoaded ? usageInsightSuccessCount : undefined,
    failureCount: usageInsightTrendLoaded ? usageInsightFailureCount : undefined
  };
  const usageInsightDetailRoute =
    usageInsightMetric === 'cost' ? '/profile/billing' : '/profile/token';
  const changeUsageInsightMetric = (metric: UsageInsightMetric) => {
    setUsageInsightMetric(metric);
  };
  const changeUsageInsightPeriod = (period: UsageCallVolumePeriod) => {
    setCallVolumePeriod(period);
  };
  const changeUsageInsightAnchorDate = (date: Date) => {
    setCallVolumeAnchorDate(date);
  };
  const copyProfileId = async () => {
    if (!user?.id) return;
    try {
      await navigator.clipboard.writeText(user.id);
      message.success('用户 ID 已复制');
    } catch {
      message.error('复制失败，请稍后重试');
    }
  };
  const sectionContent: ReactNode = (() => {
    switch (currentSection) {
      case 'token':
        return (
          <section className="profile-single-page profile-token-page">
            <ProfileSectionIntro
              title="Token 用量"
              meta="本结算周期"
              action={
                <Link className="profile-link" to="/profile/billing">
                  费用账单 <ChevronRight size={14} aria-hidden />
                </Link>
              }
            />

            <section className="profile-token-summary-grid" aria-label="Token 用量关键指标">
              <ProfileMetricTile
                icon={LineChart}
                label="本周期 Token"
                value={formatTokens(usedTokens)}
                detail={tokenQuotaDetail}
                percent={tokenLimit > 0 ? tokenPercent : undefined}
              />
              <ProfileMetricTile
                icon={Bot}
                label="本周期请求"
                value={usageUnavailable ? monthlyRequestCountText : `${monthlyRequestCountText} 次`}
                detail={requestCountDetail}
              />
              <ProfileMetricTile
                icon={WalletCards}
                label="预估费用"
                value={formatCost(usedCostCents)}
                detail={costQuotaDetail}
                percent={costLimit > 0 ? costPercent : undefined}
              />
              <ProfileMetricTile
                icon={Bot}
                label="调用智能体"
                value={agentCountText}
                detail={topAgent}
              />
            </section>

            <section className="profile-token-dashboard-grid" aria-label="Token 用量图表">
              <Panel
                className="profile-token-trend-panel"
                title="Token 趋势"
                extra={<span className="profile-panel-meta">按天</span>}
              >
                <AppUsageTrendChart
                  items={usageTrend}
                  formatTokens={formatTokens}
                  formatCost={formatCostByCurrency}
                  formatDate={formatMonthDay}
                  isLoading={usageDetailQuery.isLoading && !usageDetailQuery.data}
                  error={usageDetailQuery.error ?? null}
                  onRetry={() => void usageDetailQuery.refetch()}
                />
              </Panel>
              <Panel
                className="profile-token-breakdown-panel"
                title="智能体用量排行"
                extra={
                  <Link className="profile-link" to="/profile/billing">
                    费用 <ChevronRight size={14} aria-hidden />
                  </Link>
                }
              >
                <AppUsageBreakdownChart
                  items={agentBreakdown}
                  formatTokens={formatTokens}
                  formatCost={formatCostByCurrency}
                  isLoading={usageDetailQuery.isLoading && !usageDetailQuery.data}
                  error={usageDetailQuery.error ?? null}
                  onRetry={() => void usageDetailQuery.refetch()}
                />
              </Panel>
            </section>
          </section>
        );
      case 'billing':
        return (
          <section className="profile-single-page profile-billing-page" aria-label="费用账单">
            <ProfileSectionIntro
              title="费用账单"
              meta={costLimit > 0 ? `费用额度 ${formatCost(costLimit)}` : '未设置费用上限'}
              action={
                <Link className="profile-link" to="/profile/token">
                  Token 用量 <ChevronRight size={14} aria-hidden />
                </Link>
              }
            />
            <Panel className="profile-billing-hero-panel" title="费用概览">
              <div className="profile-billing-hero-grid">
                <div className="profile-billing-primary">
                  <span>本结算周期费用（含税）</span>
                  <strong>{formatCost(usedCostCents)}</strong>
                  <small>{costQuotaDetail}</small>
                  {costLimit > 0 && (
                    <Progress percent={costPercent} showInfo={false} size="small" />
                  )}
                </div>
                {costLimit > 0 && (
                  <div className="profile-billing-meter">
                    <Progress
                      type="circle"
                      percent={costPercent}
                      size={96}
                      strokeColor={auroraTokens.indigo}
                    />
                    <span>
                      <strong>
                        {costRemainingCents === undefined ? '不限' : formatCost(costRemainingCents)}
                      </strong>
                      <small>剩余额度</small>
                    </span>
                  </div>
                )}
                <div className="profile-billing-stat-strip" aria-label="费用关键指标">
                  <BillingStat
                    icon={LineChart}
                    label="本周期请求"
                    value={monthlyRequestCountText}
                    detail={requestCountDetail}
                  />
                  <BillingStat
                    icon={WalletCards}
                    label="平均单次"
                    value={averageCostLabel}
                    detail={usageUnavailable ? '用量恢复后显示' : '按本结算周期请求估算'}
                  />
                </div>
              </div>
            </Panel>

            <section className="profile-billing-dashboard-grid" aria-label="账单维度分析">
              <Panel className="profile-billing-trend-panel" title="费用趋势">
                <AppUsageMetricTrendChart
                  items={usageTrend}
                  metric="cost"
                  title="费用"
                  formatValue={formatCost}
                  formatDate={formatMonthDay}
                  emptyDescription="暂无费用趋势"
                  isLoading={usageDetailQuery.isLoading && !usageDetailQuery.data}
                  error={usageDetailQuery.error ?? null}
                  onRetry={() => void usageDetailQuery.refetch()}
                />
              </Panel>

              <Panel className="profile-billing-rank-panel" title="智能体费用分布">
                <AppUsageBreakdownChart
                  items={agentBreakdown}
                  formatTokens={formatTokens}
                  formatCost={formatCostByCurrency}
                  metric="cost"
                  valueLabel="费用"
                  isLoading={usageDetailQuery.isLoading && !usageDetailQuery.data}
                  error={usageDetailQuery.error ?? null}
                  onRetry={() => void usageDetailQuery.refetch()}
                />
              </Panel>

              <Panel className="profile-billing-list-panel" title="本结算周期智能体调用明细">
                {detailUsageUnavailable ? (
                  <PanelQueryAlert
                    message="用量加载失败"
                    description="当前无法读取本结算周期账单明细，请稍后重试。"
                    onRetry={() => void usageDetailQuery.refetch()}
                  />
                ) : billingDetailRows.length > 0 ? (
                  <div className="profile-billing-table-wrap">
                    <DataTable<BillingDetailRow>
                      rowKey="key"
                      className="profile-billing-detail-table"
                      columns={billingColumns}
                      dataSource={billingDetailRows}
                      pagination={false}
                      scroll={{ x: 1040 }}
                    />
                  </div>
                ) : (
                  <EmptyFeatureState
                    compact
                    icon={ReceiptText}
                    title="暂无消费明细"
                    description="本结算周期产生费用后会显示明细。"
                  />
                )}
              </Panel>
            </section>
          </section>
        );
      case 'model-access':
        return (
          <section className="profile-single-page profile-model-access-page">
            <ProfileSectionIntro
              title="模型接入"
              description="管理仅当前账号可用的供应商连接与个人模型。"
              action={
                <Link className="profile-link" to="/profile/model-access?setup=model">
                  配置引导 <ChevronRight size={14} aria-hidden />
                </Link>
              }
            />
            <Suspense fallback={<Spin />}>
              <MaasPage view="personal" />
            </Suspense>
          </section>
        );
      case 'devices':
        return <ProfileDevicesSection />;
      case 'api-keys':
        return <ProfileAPIKeysSection />;
      default:
        return (
          <>
            <section className="profile-overview-focus profile-postcard" aria-label="个人明信片">
              <div className="profile-postcard-main">
                <NameAvatar
                  backgroundColor="var(--app-primary-soft)"
                  className="profile-avatar profile-postcard-avatar"
                  color="var(--app-primary)"
                  fullText={displayName}
                  size="var(--profile-postcard-avatar-size)"
                />
                <div className="profile-postcard-copy">
                  <div className="profile-user-title-row">
                    <h1>{displayName}</h1>
                  </div>
                  <button
                    aria-label="复制用户 ID"
                    className="profile-postcard-id-button"
                    type="button"
                    onClick={copyProfileId}
                  >
                    <strong>{profileId}</strong>
                    <Copy size={13} aria-hidden />
                  </button>
                </div>
              </div>

              <div className="profile-postcard-details" aria-label="个人资料">
                <ProfilePostcardField icon={Mail} value={user?.email || '未绑定邮箱'} />
                <ProfilePostcardField icon={ShieldCheck} value={roleText} />
                <ProfilePostcardField icon={Users} value={teamLabel} />
              </div>

              <div className="profile-postcard-quota" aria-label="额度信息">
                <div className="profile-postcard-quota-heading">
                  <span>
                    <WalletCards size={16} aria-hidden />
                    个人额度
                  </span>
                </div>
                <QuotaLine
                  label="Token 额度"
                  percent={tokenPercent}
                  used={formatTokens(usedTokens)}
                  limit={tokenLimit > 0 ? formatTokens(tokenLimit) : '未设置'}
                />
                <QuotaLine
                  label="费用额度"
                  percent={costPercent}
                  used={formatCost(usedCostCents)}
                  limit={costLimit > 0 ? formatCost(costLimit) : '未设置'}
                />
              </div>
            </section>

            <section className="profile-overview-main-grid" aria-label="个人中心模块">
              <Panel className="profile-usage-insight-panel" title="用量洞察">
                <UsageInsightBoard
                  subject={{
                    scope: 'self',
                    type: 'user',
                    id: user?.id,
                    name: displayName,
                    path: teamLabel === '未加入团队' ? undefined : teamLabel,
                    detail: '个人维度'
                  }}
                  summary={usageInsightSummary}
                  trend={callVolumeTrend}
                  billingPeriod={callVolumeQuery.data?.billingPeriod}
                  activeMetric={usageInsightMetric}
                  onMetricChange={changeUsageInsightMetric}
                  period={callVolumePeriod}
                  anchorDate={callVolumeAnchorDate}
                  onPeriodChange={changeUsageInsightPeriod}
                  onAnchorDateChange={changeUsageInsightAnchorDate}
                  isLoading={callVolumeQuery.isLoading && !callVolumeQuery.data}
                  error={callVolumeQuery.error ?? null}
                  onRetry={() => void callVolumeQuery.refetch()}
                  chartType="bar"
                  breakdown={agentBreakdown}
                  breakdownTitle="智能体分布"
                  breakdownLoading={callVolumeQuery.isLoading && !callVolumeQuery.data}
                  breakdownError={callVolumeQuery.error ?? null}
                  breakdownEmptyDescription="暂无智能体调用分布"
                  onBreakdownRetry={() => void callVolumeQuery.refetch()}
                  modelBreakdown={modelBreakdown}
                  modelBreakdownTitle="模型用量"
                  modelBreakdownLoading={callVolumeQuery.isLoading && !callVolumeQuery.data}
                  modelBreakdownError={callVolumeQuery.error ?? null}
                  modelBreakdownEmptyDescription="暂无模型调用数据"
                  onModelBreakdownRetry={() => void callVolumeQuery.refetch()}
                  apiKeyBreakdown={apiKeyBreakdown}
                  apiKeyBreakdownTitle="API Key 用量"
                  apiKeyBreakdownLoading={callVolumeQuery.isLoading && !callVolumeQuery.data}
                  apiKeyBreakdownError={callVolumeQuery.error ?? null}
                  apiKeyBreakdownEmptyDescription="暂无 API Key 调用数据"
                  onApiKeyBreakdownRetry={() => void callVolumeQuery.refetch()}
                  fetchExportInsight={fetchExportInsight}
                  detailAction={
                    <Link to={usageInsightDetailRoute}>
                      查看明细 <ChevronRight size={14} aria-hidden />
                    </Link>
                  }
                  height={292}
                />
              </Panel>
            </section>
          </>
        );
    }
  })();

  return (
    <ProPageContainer scrollable>
      <main
        className={`profile-center-page${embedded ? ' profile-center-page-embedded' : ''}${currentSection === 'devices' ? ' profile-devices-page' : ''}`}
      >
        {!embedded && (
          <aside className="profile-side-panel" aria-label="个人中心菜单">
            <nav className="profile-side-nav">
              {sideNavGroups.map((group) => (
                <section className="profile-side-nav-group" key={group.title}>
                  <strong>{group.title}</strong>
                  <div>
                    {group.items.map((item) => (
                      <NavLink
                        className={({ isActive }) =>
                          `profile-side-nav-item${isActive ? ' profile-side-nav-item-active' : ''}`
                        }
                        end={item.to === '/profile'}
                        key={item.key}
                        to={item.to}
                      >
                        <item.icon size={17} aria-hidden />
                        <span>{item.label}</span>
                      </NavLink>
                    ))}
                  </div>
                </section>
              ))}
            </nav>
            <PlatformFeedback variant="card" className="profile-platform-feedback-card" />
          </aside>
        )}

        <section className="profile-main-column">{sectionContent}</section>
      </main>
    </ProPageContainer>
  );
}

function QuotaLine({
  label,
  percent,
  used,
  limit
}: {
  label: string;
  percent: number;
  used: string;
  limit: string;
}) {
  return (
    <div className="profile-quota-line">
      <div>
        <span>{label}</span>
        <strong>{limit === '未设置' ? '未设上限' : percent + '%'}</strong>
      </div>
      {limit !== '未设置' && <Progress percent={percent} showInfo={false} size="small" />}
      <small>
        已用 {used}
        {limit !== '未设置' ? ' / ' + limit : ''}
      </small>
    </div>
  );
}

function BillingStat({
  icon: Icon,
  label,
  value,
  detail
}: {
  icon: IconComponent;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="profile-billing-stat">
      <span>
        <Icon size={17} aria-hidden />
      </span>
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
        <em>{detail}</em>
      </div>
    </div>
  );
}

function Panel({
  id,
  title,
  extra,
  className,
  children
}: {
  id?: string;
  title: string;
  extra?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`profile-panel ${className ?? ''}`} id={id}>
      <div className="profile-panel-heading">
        <h2>{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function ProfileSectionIntro({
  title,
  description,
  meta,
  action
}: {
  title: string;
  description?: string;
  meta?: string;
  action?: ReactNode;
}) {
  return (
    <header className="profile-section-intro">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {(meta || action) && (
        <div className="profile-section-intro-aside">
          {meta && <span>{meta}</span>}
          {action}
        </div>
      )}
    </header>
  );
}

function ProfileMetricTile({
  icon: Icon,
  label,
  value,
  detail,
  percent
}: {
  icon: IconComponent;
  label: string;
  value: string;
  detail: string;
  percent?: number;
}) {
  return (
    <article className="profile-metric-tile">
      <span className="profile-metric-tile-icon">
        <Icon size={18} aria-hidden />
      </span>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
        {typeof percent === 'number' && (
          <Progress percent={percent} showInfo={false} size="small" />
        )}
      </div>
    </article>
  );
}

function ProfilePostcardField({ icon: Icon, value }: { icon: IconComponent; value: string }) {
  return (
    <div className="profile-postcard-field">
      <span className="profile-postcard-field-icon">
        <Icon size={16} aria-hidden />
      </span>
      <div>
        <strong>{value}</strong>
      </div>
    </div>
  );
}

function PanelQueryAlert({
  message,
  description,
  onRetry
}: {
  message: string;
  description: string;
  onRetry: () => void;
}) {
  return (
    <Alert
      type="error"
      showIcon
      title={message}
      description={
        <div className="profile-panel-alert-body">
          <span>{description}</span>
          <Button size="small" onClick={onRetry}>
            重试
          </Button>
        </div>
      }
    />
  );
}

function EmptyFeatureState({
  icon: Icon,
  title,
  description,
  action,
  compact = false
}: {
  icon: IconComponent;
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`profile-empty-state${compact ? ' profile-empty-state-compact' : ''}`}>
      <Icon size={compact ? 18 : 24} aria-hidden />
      <strong>{title}</strong>
      <span>{description}</span>
      {action}
    </div>
  );
}

function percentOf(used: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

function buildBillingDetailRows(
  breakdown: UsageBreakdown[] | undefined,
  month: string,
  billingPeriod?: UsageBillingPeriod
) {
  const period = formatBillingPeriod(month, billingPeriod);
  return (breakdown ?? [])
    .filter((item) => item.costCents > 0 || item.totalTokens > 0 || item.requestCount > 0)
    .slice()
    .sort((a, b) => b.costCents - a.costCents)
    .map((item, index) => {
      const cache = resolveCacheTokenBuckets(item);
      return {
        key: item.id || item.label || `billing-row-${index}`,
        label: item.label || item.id || '未知智能体',
        period,
        requestCount: item.requestCount,
        promptTokens: item.promptTokens,
        completionTokens: item.completionTokens,
        implicitCacheHitTokens: cache.implicitCacheHitTokens,
        explicitCacheReadTokens: cache.explicitCacheReadTokens,
        explicitCacheCreateTokens: cache.explicitCacheCreateTokens,
        totalTokens: item.totalTokens,
        cost: formatCostByCurrency(item.costByCurrency, item.costCents)
      };
    });
}

function formatBillingPeriod(month: string, billingPeriod?: UsageBillingPeriod): string {
  const start = billingPeriod?.start.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  const exclusiveEnd = billingPeriod?.end.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  if (start && exclusiveEnd) {
    const end = new Date(`${exclusiveEnd}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() - 1);
    return `${start} ～ ${end.toISOString().slice(0, 10)}`;
  }
  const [year, rawMonth] = month.split('-');
  const monthNumber = Number(rawMonth);
  if (!year || !Number.isFinite(monthNumber) || monthNumber < 1 || monthNumber > 12) {
    return '当前结算周期';
  }
  return `周期 ${year}-${String(monthNumber).padStart(2, '0')}`;
}

function resolveTeamPathLabel(user: unknown, fallbackTeamId?: string): string {
  const record = isRecord(user) ? user : {};
  const pathCandidates = [
    record.teamPath,
    record.teamPath,
    record.teamFullPath,
    record.teamFullPath,
    record.departmentPath,
    record.departmentPath,
    record.teamNames,
    record.teamNames,
    record.teams
  ];

  for (const candidate of pathCandidates) {
    const parts = normalizeTeamPathParts(candidate);
    if (parts.length > 0) return parts.join('/');
  }

  const singleNameCandidates = [
    record.teamName,
    record.teamName,
    record.departmentName,
    record.departmentName,
    record.department,
    record.deptName,
    record.deptName
  ];

  for (const candidate of singleNameCandidates) {
    const parts = normalizeTeamPathParts(candidate);
    if (parts.length > 0) return parts.join('/');
  }

  return fallbackTeamId ? compactId(fallbackTeamId) : '未加入团队';
}

function normalizeTeamPathParts(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => normalizeTeamPathParts(item)).filter(Boolean);
  }

  if (typeof value === 'string') {
    return value
      .split(/[/>｜|,，、]+/)
      .map((part) => part.trim())
      .filter(Boolean);
  }

  if (isRecord(value)) {
    return normalizeTeamPathParts(
      value.name ?? value.displayName ?? value.displayName ?? value.label ?? value.path
    );
  }

  return [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatRoles(roles: string[] | undefined): string {
  const labels: Record<string, string> = {
    systemAdmin: '系统管理员',
    system_admin: '系统管理员',
    tenantAdmin: '企业管理员',
    tenant_admin: '企业管理员',
    member: '成员',
    employee: '成员'
  };
  if (!roles || roles.length === 0) return '成员';
  return roles.map((role) => labels[role] ?? role).join(' / ');
}

function compactId(value: string): string {
  if (value.length <= 12) return value;
  return `${value.slice(0, 4)}_${value.slice(-8)}`;
}

function formatMonthDay(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(5, 10);
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
