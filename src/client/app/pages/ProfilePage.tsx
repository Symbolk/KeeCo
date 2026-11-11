import { PersonalModelSettings } from './PersonalModelSettings';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { copyTextToClipboard } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import AccountQuotaSummary from '../components/AccountQuotaSummary';
import ProfileDevicesSection from './ProfileDevicesSection';
import ProfileDeviceConnections from './ProfileDeviceConnections';
import ConnectionCardPage from './ConnectionCardPage';
import ProfileConnectionsPage from './ProfileConnectionsPage';
import { ProfileUnifiedConnection, useAccountConnection } from './ProfileUnifiedConnection';
import { Alert, App, Button, Progress, Skeleton, Spin } from '@keeco/components/basic';
import type { TableProps } from '@keeco/components/basic';
import {
  Bot,
  ChevronRight,
  Copy,
  Download,
  KeyRound,
  LineChart,
  Mail,
  ReceiptText,
  Server,
  ShieldCheck,
  Users,
  WalletCards
} from 'lucide-react';
import { useCallback, useMemo, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation } from 'react-router-dom';
import {
  usageApi,
  isAccountMeResponse,
  type UsageBillingPeriod,
  type UsageBreakdown,
  type UsageQueryParams
} from '@keeco/shared/api';
import {
  EMPTY_CACHE_TOKEN_BUCKETS,
  formatCost,
  formatCostByCurrency,
  formatTokens,
  resolveCacheTokenBuckets
} from '@keeco/shared/domain';
import {
  useAccountWorkContexts,
  useSelfProfile,
  useAccountQuotas,
  useSelfUsage
} from '@keeco/shared/hooks';
import { NameAvatar, QueryState } from '@keeco/components/basic';
import {
  DataTable,
  UsageInsightBoard,
  buildUsageCallVolumeQueryParams,
  formatBillingPeriodRange,
  normalizeUsageCallVolumeTrend,
  useUsageInsightControls,
  type UsageCallVolumePeriod,
  type UsageInsightMetric,
  type UsageInsightExportPayload
} from '@keeco/components/advanced';
import { ProPageContainer } from '@keeco/components/advanced';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import PlatformFeedback from '../components/PlatformFeedback';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import {
  AppUsageBreakdownChart,
  AppUsageMetricTrendChart,
  AppUsageTrendChart
} from './AppUsageCharts';
import ProfileAPIKeysSection from './ProfileAPIKeysSection';
import DesktopDownloadsPage from './DesktopDownloadsPage';
import { readHostBridge } from '../../shared/host/hostBridge';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { useAuth } from '@keeco/shared/auth';

type IconComponent = ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>;
type ProfileSection =
  | 'overview'
  | 'token'
  | 'billing'
  | 'model-access'
  | 'api-keys'
  | 'insights'
  | 'devices'
  | 'connections'
  | 'downloads';

interface NavItem {
  key: ProfileSection;
  label: string;
  icon: IconComponent;
  to: string;
  webOnly?: boolean;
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
  exactCost?: string;
}

const sideNavItems: NavItem[] = [
  {
    key: 'overview',
    get label() {
      return interfaceCopy('我的 KeeCo');
    },
    icon: WalletCards,
    to: '/profile'
  },
  {
    key: 'token',
    get label() {
      return interfaceCopy('Token 用量');
    },
    icon: LineChart,
    to: '/profile/token'
  },
  {
    key: 'billing',
    get label() {
      return interfaceCopy('费用账单');
    },
    icon: ReceiptText,
    to: '/profile/billing'
  },
  {
    key: 'model-access',
    get label() {
      return interfaceCopy('模型服务');
    },
    icon: Server,
    to: '/profile/model-access'
  },
  { key: 'api-keys', label: 'API Keys', icon: KeyRound, to: '/profile/api-keys' },
  {
    key: 'devices',
    get label() {
      return interfaceCopy('设备');
    },
    icon: ShieldCheck,
    to: '/profile/devices'
  },
  {
    key: 'downloads',
    get label() {
      return interfaceCopy('下载应用');
    },
    icon: Download,
    to: '/profile/downloads',
    webOnly: true
  }
];

const sideNavGroups: NavGroup[] = [
  {
    get title() {
      return interfaceCopy('个人中心');
    },
    items: sideNavItems.slice(0, 1)
  },
  {
    get title() {
      return interfaceCopy('资源与额度');
    },
    items: sideNavItems.slice(1, 4)
  },
  {
    get title() {
      return interfaceCopy('账户与治理');
    },
    items: sideNavItems.slice(4)
  }
];

function resolveProfileSection(pathname: string): ProfileSection {
  if (pathname === '/profile/insights') return 'insights';
  // Existing account and device flows can still open connection details without a menu entry.
  if (pathname === '/profile/connections') return 'connections';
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
const PROFILE_USAGE_DETAIL_SECTIONS = 'totals,trend_basic,by_agent,by_instance,by_model';
/** 概览洞察：趋势与分布共用同一日期范围，避免指标/图表/分布口径不一致。 */
const PROFILE_USAGE_INSIGHT_SECTIONS =
  'totals,trend_basic,by_agent,by_instance,by_model,by_api_key';

export default function ProfilePage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const section = resolveProfileSection(useLocation().pathname);
  const signedIn = useSignedIn();
  const connection = useAccountConnection();
  const { user } = useAuth();
  const localOwner = user?.kind === 'local-owner';
  if (section === 'overview')
    return <ProfilePageLayout currentSection={section} sectionContent={<ConnectionCardPage />} />;
  // 2026-10-30 身份、设备与连接器的插件设计 §8：设置中的“连接”落在
  // 通用连接面（提供方目录 + 当前主体可见的连接 + 通用连接对话框）。
  if (signedIn && section === 'connections')
    return (
      <ProfilePageLayout
        currentSection={section}
        sectionContent={
          <>
            {localOwner && <ProfileUnifiedConnection />}
            <ProfileConnectionsPage />
          </>
        }
      />
    );
  if (section === 'downloads')
    return <ProfilePageLayout currentSection={section} sectionContent={<DesktopDownloadsPage />} />;
  if (signedIn && section === 'devices')
    return (
      <ProfilePageLayout
        currentSection={section}
        sectionContent={
          <>
            <ProfileDeviceConnections />
            {!localOwner && <ProfileDevicesSection collapsible />}
          </>
        }
      />
    );
  if (signedIn && !connection.data)
    return (
      <ProfilePageLayout
        currentSection={section}
        sectionContent={
          connection.isError ? (
            <Alert
              type="warning"
              title={interfaceCopy('账号连接状态暂不可用')}
              action={
                <Button type="text" onClick={() => void connection.refetch()}>
                  {interfaceCopy('重试')}
                </Button>
              }
            />
          ) : (
            <Skeleton active paragraph={{ rows: 5 }} />
          )
        }
      />
    );
  if (signedIn && (localOwner || connection.data?.mode === 'local')) {
    if (section === 'token' || section === 'billing' || section === 'insights')
      return <Navigate to="/profile" replace />;
    if (section === 'model-access')
      return (
        <ProfilePageLayout currentSection={section} sectionContent={<PersonalModelSettings />} />
      );
    if (section === 'api-keys')
      return (
        <ProfilePageLayout
          currentSection={section}
          sectionContent={
            <section className="profile-single-page">
              <ProfileSectionIntro
                title="API Keys"
                description={interfaceCopy('本机通过设备授权使用企业资源，无需复制企业 API Key。')}
              />
              <p>
                {interfaceCopy('当前客户端尚未提供供其他本地智能体框架连接的模型代理与访问密钥。')}
              </p>
              <Link className="profile-link" to="/profile">
                {interfaceCopy('查看企业与资源 ')}
                <ChevronRight size={14} aria-hidden />
              </Link>
            </section>
          }
        />
      );
  }
  return <ProfileAccountPage />;
}

function ProfileAccountPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const location = useLocation();
  const { message } = App.useApp();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const usageMonth = currentMonth();
  const currentSection = resolveProfileSection(location.pathname);
  const isOverviewSection = currentSection === 'insights';
  const needsDetailUsage = currentSection === 'token' || currentSection === 'billing';
  const profile = useSelfProfile({ enabled: signedIn });
  const profileData = profile.data;
  const accountProfile = isAccountMeResponse(profileData) ? profileData : undefined;
  const memberships = useAccountWorkContexts(accountProfile?.id, signedIn && !!accountProfile);
  const quota = useAccountQuotas({ enabled: signedIn });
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
  } = useUsageInsightControls('tokens', PROFILE_USAGE_INSIGHT_SECTIONS, 'billing');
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
        title: interfaceCopy('模型'),
        dataIndex: 'label',
        key: 'label',
        width: 220,
        render: (value: string) => <strong>{value}</strong>
      },
      {
        title: interfaceCopy('账期'),
        dataIndex: 'period',
        key: 'period',
        width: 120
      },
      {
        title: interfaceCopy('请求数'),
        dataIndex: 'requestCount',
        key: 'requestCount',
        width: 100,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => value.toLocaleString(interfaceLocale())
      },
      {
        title: interfaceCopy('输入 Token'),
        dataIndex: 'promptTokens',
        key: 'promptTokens',
        width: 120,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => value.toLocaleString(interfaceLocale())
      },
      {
        title: interfaceCopy('输出 Token'),
        dataIndex: 'completionTokens',
        key: 'completionTokens',
        width: 120,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => value.toLocaleString(interfaceLocale())
      },
      {
        title: <span title="缓存命中已包含在输入 Token 中，不重复计入合计">隐式缓存命中</span>,
        dataIndex: 'implicitCacheHitTokens',
        key: 'implicitCacheHitTokens',
        width: 110,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => value.toLocaleString(interfaceLocale())
      },
      {
        title: interfaceCopy('显式缓存读取'),
        dataIndex: 'explicitCacheReadTokens',
        key: 'explicitCacheReadTokens',
        width: 110,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => value.toLocaleString(interfaceLocale())
      },
      {
        title: interfaceCopy('显式缓存创建'),
        dataIndex: 'explicitCacheCreateTokens',
        key: 'explicitCacheCreateTokens',
        width: 110,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => value.toLocaleString(interfaceLocale())
      },
      {
        title: interfaceCopy('合计 Token'),
        dataIndex: 'totalTokens',
        key: 'totalTokens',
        width: 120,
        align: 'right',
        className: 'profile-number-cell',
        render: (value: number) => value.toLocaleString(interfaceLocale())
      },
      {
        title: <span title="按人民币分分摊汇总尾差；悬停金额可查看精确费用">费用</span>,
        dataIndex: 'cost',
        key: 'cost',
        width: 140,
        align: 'right',
        className: 'profile-number-cell profile-cost-cell',
        render: (value: string, row: BillingDetailRow) => (
          <span title={row.exactCost ? `精确费用：￥${row.exactCost}` : undefined}>{value}</span>
        )
      }
    ],
    [interfaceLanguage]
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
        costByCurrency: undefined,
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
        <main className="profile-query-state" aria-label={interfaceCopy('个人中心状态')}>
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

  const user = accountProfile;
  const usageSummary = needsDetailUsage
    ? (usageDetailQuery.data ?? usageSummaryQuery.data)
    : usageSummaryQuery.data;
  const usagePeriodKey = usageSummary?.billingPeriod?.key ?? usageMonth;
  const usageDetail = usageDetailQuery.data;
  const overviewInsightUsage = callVolumeQuery.data;
  const breakdownUsage = needsDetailUsage ? usageDetailQuery.data : overviewInsightUsage;
  const usageUnavailable = needsDetailUsage
    ? Boolean(usageDetailQuery.error) && !usageDetailQuery.data
    : Boolean(usageSummaryQuery.error) && !usageSummaryQuery.data;
  const detailUsageUnavailable = Boolean(usageDetailQuery.error) && !usageDetailQuery.data;
  const breakdownUsageUnavailable = needsDetailUsage
    ? detailUsageUnavailable
    : Boolean(callVolumeQuery.error) && !callVolumeQuery.data;
  const overviewBreakdownLoading =
    isOverviewSection && callVolumeQuery.isLoading && !callVolumeQuery.data;
  const usedTokens = usageSummary?.totals.totalTokens ?? 0;
  const usedCostCents = usageSummary?.totals.costCents ?? 0;
  const tokenQuotaDetail = '成员额度按企业分别展示';
  const costQuotaDetail = '成员额度按企业分别展示';
  const usageTrend = usageDetail?.trend ?? [];
  const accountQuotas = (
    <AccountQuotaSummary
      data={quota.data?.map((entry) =>
        entry.status === 'available' &&
        entry.tenantId === usageSummary?.tenantId &&
        usageSummary?.memberQuota
          ? { ...entry, quota: usageSummary.memberQuota }
          : entry
      )}
      hasError={Boolean(quota.error) || quota.isError}
    />
  );
  const monthlyRequestCount = usageSummary?.totals.requestCount ?? 0;
  const monthlyRequestCountText = usageUnavailable
    ? '—'
    : monthlyRequestCount.toLocaleString(interfaceLocale());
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
    usageDetail?.byModel,
    usagePeriodKey,
    usageSummary?.billingPeriod
  );
  const modelDetails = (
    <Panel className="profile-billing-list-panel" title="本结算周期模型明细">
      {detailUsageUnavailable ? (
        <PanelQueryAlert
          message="用量加载失败"
          description="当前无法读取本结算周期账单明细，请稍后重试。"
          onRetry={() => void usageDetailQuery.refetch()}
        />
      ) : usageDetailQuery.isLoading && !usageDetailQuery.data ? (
        <Spin aria-label="正在读取模型明细" />
      ) : billingDetailRows.length > 0 ? (
        <div className="profile-billing-table-wrap">
          <DataTable<BillingDetailRow>
            rowKey="key"
            className="profile-billing-detail-table"
            columns={billingColumns}
            dataSource={[
              ...billingDetailRows,
              ...buildBillingDetailRows(
                usageSummary?.totals
                  ? [{ ...usageSummary.totals, id: 'usage:total', label: '合计' }]
                  : [],
                usagePeriodKey,
                usageSummary?.billingPeriod
              )
            ]}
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
  );
  const displayName = user?.displayName || user?.email || '成员';
  const roleText = '个人账号';
  // The member/storage user ID is not the person's authoritative account ID.
  const accountId = memberships.isError ? undefined : memberships.data?.accountId;
  const profileId =
    accountId ??
    (memberships.isError
      ? '账号 ID 读取失败'
      : memberships.isLoading
        ? '正在读取账号 ID…'
        : '账号 ID 暂不可用');
  const teamNames = memberships.data?.contexts
    .filter((context) => context.state === 'active')
    .flatMap((context) =>
      context.teams?.length
        ? context.teams.map((team) => `${context.name} / ${team.name}`)
        : context.kind === 'team'
          ? [context.name]
          : []
    );
  const teamLabel = memberships.isError
    ? '团队信息读取失败'
    : !memberships.data
      ? '正在读取团队…'
      : teamNames?.join('、') || '未加入团队';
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
    costByCurrency: undefined,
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
    if (!accountId) return;
    try {
      if (!(await copyTextToClipboard(accountId))) throw new Error('复制失败');
      message.success('账号 ID 已复制');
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
              title={interfaceCopy('Token 用量')}
              meta="本结算周期"
              action={
                <>
                  <Link className="profile-link" to="/profile/insights">
                    {interfaceCopy('用量洞察')}
                  </Link>
                  <Button
                    type="text"
                    loading={usageDetailQuery.isFetching}
                    onClick={retryBootstrapQueries}
                  >
                    刷新
                  </Button>
                  <Link className="profile-link" to="/profile/billing">
                    费用账单 <ChevronRight size={14} aria-hidden />
                  </Link>
                </>
              }
            />

            <section
              className="profile-token-summary-grid"
              aria-label={interfaceCopy('Token 用量关键指标')}
            >
              <ProfileMetricTile
                icon={LineChart}
                label={interfaceCopy('本周期 Token')}
                value={usageUnavailable ? '—' : formatTokens(usedTokens)}
                detail={tokenQuotaDetail}
              />
              <ProfileMetricTile
                icon={Bot}
                label={interfaceCopy('本周期请求')}
                value={usageUnavailable ? monthlyRequestCountText : `${monthlyRequestCountText} 次`}
                detail={requestCountDetail}
              />
              <ProfileMetricTile
                icon={WalletCards}
                label={interfaceCopy('已计费用')}
                value={usageUnavailable ? '—' : formatCost(usedCostCents)}
                detail={costQuotaDetail}
              />
              <ProfileMetricTile
                icon={Bot}
                label={interfaceCopy('调用智能体')}
                value={agentCountText}
                detail={topAgent}
              />
            </section>

            <Panel title={interfaceCopy('我的成员额度')}>{accountQuotas}</Panel>
            <section
              className="profile-token-dashboard-grid"
              aria-label={interfaceCopy('Token 用量图表')}
            >
              <Panel
                className="profile-token-trend-panel"
                title={interfaceCopy('Token 趋势')}
                extra={<span className="profile-panel-meta">{interfaceCopy('按天')}</span>}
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
                title={interfaceCopy('智能体用量排行')}
                extra={
                  <Link className="profile-link" to="/profile/billing">
                    {interfaceCopy('费用 ')}
                    <ChevronRight size={14} aria-hidden />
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
            {modelDetails}
          </section>
        );
      case 'billing':
        return (
          <section
            className="profile-single-page profile-billing-page"
            aria-label={interfaceCopy('费用账单')}
          >
            <ProfileSectionIntro
              title={interfaceCopy('费用账单')}
              meta="成员额度按企业分别展示"
              action={
                <>
                  <Button
                    type="text"
                    loading={usageDetailQuery.isFetching}
                    onClick={retryBootstrapQueries}
                  >
                    刷新
                  </Button>
                  <Link className="profile-link" to="/profile/token">
                    Token 用量 <ChevronRight size={14} aria-hidden />
                  </Link>
                </>
              }
            />
            <Panel className="profile-billing-hero-panel" title={interfaceCopy('费用概览')}>
              <div className="profile-billing-hero-grid">
                <div className="profile-billing-primary">
                  <span>本结算周期费用（含税）</span>
                  <strong>{usageUnavailable ? '—' : formatCost(usedCostCents)}</strong>
                  <small>{costQuotaDetail}</small>
                </div>
                <div
                  className="profile-billing-stat-strip"
                  aria-label={interfaceCopy('费用关键指标')}
                >
                  <BillingStat
                    icon={LineChart}
                    label={interfaceCopy('本周期请求')}
                    value={monthlyRequestCountText}
                    detail={requestCountDetail}
                  />
                  <BillingStat
                    icon={WalletCards}
                    label={interfaceCopy('平均单次')}
                    value={averageCostLabel}
                    detail={usageUnavailable ? '用量恢复后显示' : '按本结算周期请求估算'}
                  />
                </div>
              </div>
            </Panel>

            <Panel title={interfaceCopy('我的成员额度')}>{accountQuotas}</Panel>
            <section
              className="profile-billing-dashboard-grid"
              aria-label={interfaceCopy('账单维度分析')}
            >
              <Panel className="profile-billing-trend-panel" title={interfaceCopy('费用趋势')}>
                <AppUsageMetricTrendChart
                  items={usageTrend}
                  metric="cost"
                  title={interfaceCopy('费用')}
                  formatValue={formatCost}
                  formatDate={formatMonthDay}
                  emptyDescription="暂无费用趋势"
                  isLoading={usageDetailQuery.isLoading && !usageDetailQuery.data}
                  error={usageDetailQuery.error ?? null}
                  onRetry={() => void usageDetailQuery.refetch()}
                />
              </Panel>

              <Panel className="profile-billing-rank-panel" title={interfaceCopy('智能体费用分布')}>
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

              {modelDetails}
            </section>
          </section>
        );
      case 'model-access':
        return (
          <section className="profile-single-page profile-model-access-page">
            <PersonalModelSettings />
          </section>
        );
      case 'devices':
        return (
          <>
            <ProfileDeviceConnections />
            <ProfileDevicesSection collapsible />
          </>
        );
      case 'connections':
        return <Navigate to="/market/plugins" replace />;
      case 'api-keys':
        return <ProfileAPIKeysSection />;
      default:
        return (
          <>
            <section
              className="profile-overview-focus profile-postcard"
              aria-label={interfaceCopy('个人明信片')}
            >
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
                  <ControlButton
                    aria-label={interfaceCopy('复制账号 ID')}
                    className="profile-postcard-id-button"
                    disabled={!accountId}
                    htmlType="button"
                    title={
                      accountId ? interfaceCopy('账号 ID：{{v0}}', { v0: accountId }) : profileId
                    }
                    onClick={copyProfileId}
                  >
                    <strong>{profileId}</strong>
                    <Copy size={13} aria-hidden />
                  </ControlButton>
                </div>
              </div>

              <div className="profile-postcard-details" aria-label={interfaceCopy('个人资料')}>
                <ProfilePostcardField icon={Mail} value={user?.email || '未绑定邮箱'} />
                <ProfilePostcardField icon={ShieldCheck} value={roleText} />
                <ProfilePostcardField icon={Users} value={teamLabel} />
              </div>

              <div className="profile-postcard-quota" aria-label={interfaceCopy('额度信息')}>
                <div className="profile-postcard-quota-heading">
                  <span>
                    <WalletCards size={16} aria-hidden />
                    {interfaceCopy('我的成员额度')}
                  </span>
                </div>
                {accountQuotas}
              </div>
            </section>

            <section
              className="profile-overview-main-grid"
              aria-label={interfaceCopy('个人中心模块')}
            >
              <Panel className="profile-usage-insight-panel" title={interfaceCopy('用量洞察')}>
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
                      {interfaceCopy('查看明细 ')}
                      <ChevronRight size={14} aria-hidden />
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

  return <ProfilePageLayout currentSection={currentSection} sectionContent={sectionContent} />;
}

function ProfilePageLayout({
  currentSection,
  sectionContent
}: {
  currentSection: ProfileSection;
  sectionContent: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const embedded = useDesktopWindow()?.embedded === true;
  const compact = useCompactViewport();
  const local = useAccountConnection().data?.mode === 'local';
  const settings = useSettingsLayout();
  if (settings) return <section className="profile-main-column">{sectionContent}</section>;
  return (
    <ProPageContainer scrollable>
      <main
        className={`profile-center-page${embedded ? ' profile-center-page-embedded' : ''}${currentSection === 'devices' ? ' profile-devices-page' : ''}`}
      >
        {!embedded && !compact && (
          <aside className="profile-side-panel" aria-label={interfaceCopy('个人中心菜单')}>
            <nav className="profile-side-nav">
              {sideNavGroups.map((group) => (
                <section className="profile-side-nav-group" key={group.title}>
                  <strong>{group.title}</strong>
                  <div>
                    {group.items
                      .filter((item) => !local || !['token', 'billing'].includes(item.key))
                      .filter((item) => !item.webOnly || !readHostBridge())
                      .map((item) => (
                        <Link
                          className={`profile-side-nav-item${item.key === (currentSection === 'insights' ? 'token' : currentSection) ? ' profile-side-nav-item-active' : ''}`}
                          aria-current={
                            item.key === (currentSection === 'insights' ? 'token' : currentSection)
                              ? 'page'
                              : undefined
                          }
                          key={item.key}
                          to={item.to}
                        >
                          <item.icon size={17} aria-hidden />
                          <span>{item.label}</span>
                        </Link>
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
  meta,
  action
}: {
  title: string;
  description?: string;
  meta?: string;
  action?: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const settings = useSettingsLayout();
  if (settings && !meta && !action) return null;
  return (
    <header className="profile-section-intro">
      {!settings && (
        <div>
          <h1>{title}</h1>
        </div>
      )}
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <Alert
      type="error"
      showIcon
      title={message}
      description={
        <div className="profile-panel-alert-body">
          <span>{description}</span>
          <Button size="small" onClick={onRetry}>
            {interfaceCopy('重试')}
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className={`profile-empty-state${compact ? ' profile-empty-state-compact' : ''}`}>
      <Icon size={compact ? 18 : 24} aria-hidden />
      <strong>{title}</strong>
      <span>{description}</span>
      {action}
    </div>
  );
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
        label: item.label || item.id || interfaceCopy('未记录模型'),
        period,
        requestCount: item.requestCount,
        promptTokens: item.promptTokens,
        completionTokens: item.completionTokens,
        implicitCacheHitTokens: cache.implicitCacheHitTokens,
        explicitCacheReadTokens: cache.explicitCacheReadTokens,
        explicitCacheCreateTokens: cache.explicitCacheCreateTokens,
        totalTokens: item.totalTokens,
        cost: formatCost(item.costCents),
        exactCost: item.cost === undefined ? undefined : String(item.cost)
      };
    });
}

function formatBillingPeriod(month: string, billingPeriod?: UsageBillingPeriod): string {
  if (billingPeriod) return formatBillingPeriodRange(billingPeriod);
  const [year, rawMonth] = month.split('-');
  const monthNumber = Number(rawMonth);
  if (!year || !Number.isFinite(monthNumber) || monthNumber < 1 || monthNumber > 12) {
    return '当前结算周期';
  }
  return `周期 ${year}-${String(monthNumber).padStart(2, '0')}`;
}

function formatMonthDay(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(5, 10);
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
