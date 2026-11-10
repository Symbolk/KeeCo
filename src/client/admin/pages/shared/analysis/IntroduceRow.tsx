import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { InfoCircleOutlined } from '@ant-design/icons';
import { Progress, Tooltip, theme } from '@keeco/components/basic';
import type {
  ObservabilityHealthScore,
  ObservabilitySummary,
  UsageSummary
} from '@keeco/shared/api';
import { asYuan, formatTokens, formatYuanByCurrency } from '@keeco/shared/domain';
import { AnalysisChartCard } from './AnalysisChartCard';
import {
  type AnalysisScope,
  activeCallerCount,
  activeUserTrendPoints,
  averagePointValues,
  capacityFootnote,
  dailyAverage,
  formatMetricValue,
  healthProgress,
  meteringLabel,
  sparklineYDomain,
  successRate,
  trendToPoints
} from './analysisMetrics';
import {
  type AnalysisRangeValue,
  type AnalysisSpecialPeriod,
  analysisAverageLabel,
  analysisBucketGrainLabel,
  analysisPeriodLabel,
  analysisTrendInterval
} from './analysisTimeRange';
import { LightweightTrendChart } from './LightweightCharts';

export function IntroduceRow({
  scope,
  range,
  period,
  loading,
  usage,
  summary,
  health
}: {
  scope: AnalysisScope;
  range: AnalysisRangeValue;
  period?: AnalysisSpecialPeriod;
  loading?: boolean;
  usage?: UsageSummary;
  summary?: ObservabilitySummary;
  health: ObservabilityHealthScore;
}) {
  const trend = usage?.trend ?? [];
  const interval = analysisTrendInterval(range, period);
  const visitPoints = trendToPoints(trend, 'tokens', interval, range);
  const requestPoints = trendToPoints(trend, 'requests', interval, range);
  const activePoints = activeUserTrendPoints(trend, interval, range);
  const { token } = theme.useToken();
  const rate = successRate(trend);
  const healthPct = healthProgress(health);
  const primary = token.colorPrimary || '#3264d6';
  const isPlatform = scope === 'platform';
  const periodLabel = analysisPeriodLabel(range, period);
  const averageLabel = analysisAverageLabel(range, period);
  const grainLabel = analysisBucketGrainLabel(range, period);
  const activeCallers = activeCallerCount(usage);
  const topCaller = [...(usage?.byUser ?? [])].sort((a, b) => b.requestCount - a.requestCount)[0];
  const tokenYDomain = sparklineYDomain(visitPoints);
  const requestYDomain = sparklineYDomain(requestPoints);
  const activeYDomain = sparklineYDomain(activePoints);
  const cardCount = healthPct == null ? 4 : 5;

  return (
    <div
      className="analysis-introduce-row"
      data-kpi-count={cardCount}
      style={{ ['--analysis-kpi-count' as string]: String(cardCount) }}
    >
      <AnalysisChartCard
        loading={loading}
        title={`${periodLabel}成本`}
        action={
          <Tooltip
            title={isPlatform ? `按平台计量汇总的${periodLabel}成本` : `本工作区${periodLabel}费用`}
          >
            <InfoCircleOutlined />
          </Tooltip>
        }
        total={formatYuanByCurrency(usage?.totals.costByCurrency, asYuan(usage?.totals.cost))}
        footer={
          <span>
            {averageLabel}成本{' '}
            <strong>{formatMetricValue(dailyAverage(trend, 'cost'), 'cost')}</strong>
          </span>
        }
      >
        <span className="analysis-chart-card-hint">{meteringLabel(usage?.meta?.healthStatus)}</span>
      </AnalysisChartCard>

      <AnalysisChartCard
        loading={loading}
        title={`${periodLabel} Token`}
        action={
          <Tooltip
            title={
              isPlatform ? `${periodLabel}平台累计 Token 消耗` : `本工作区${periodLabel} Token 消耗`
            }
          >
            <InfoCircleOutlined />
          </Tooltip>
        }
        total={formatTokens(usage?.totals.totalTokens ?? 0)}
        footer={
          <span>
            {averageLabel} Token <strong>{formatTokens(dailyAverage(trend, 'tokens'))}</strong>
          </span>
        }
      >
        <LightweightTrendChart
          ariaLabel={`${periodLabel} Token 趋势`}
          color={primary}
          compact
          data={visitPoints}
          height={46}
          mode="area"
          yDomain={tokenYDomain}
        />
      </AnalysisChartCard>

      <AnalysisChartCard
        loading={loading}
        title={`${periodLabel}调用`}
        action={
          <Tooltip
            title={
              isPlatform ? `${periodLabel}平台 API 调用次数` : `本工作区${periodLabel} API 调用次数`
            }
          >
            <InfoCircleOutlined />
          </Tooltip>
        }
        total={(usage?.totals.requestCount ?? 0).toLocaleString(interfaceLocale())}
        footer={
          <span>
            成功率 <strong>{rate == null ? '—' : `${rate}%`}</strong>
          </span>
        }
      >
        <LightweightTrendChart
          ariaLabel={`${periodLabel}调用趋势`}
          color={primary}
          compact
          data={requestPoints}
          height={46}
          mode="area"
          yDomain={requestYDomain}
        />
      </AnalysisChartCard>

      <AnalysisChartCard
        loading={loading}
        title={`${periodLabel}活跃用户`}
        action={
          <Tooltip
            title={`所选时间范围内实际产生过调用的用户数；趋势${grainLabel}去重统计，仅启用未使用不计`}
          >
            <InfoCircleOutlined />
          </Tooltip>
        }
        total={activeCallers.toLocaleString(interfaceLocale())}
        footer={
          <span>
            {averageLabel}活跃{' '}
            <strong>{averagePointValues(activePoints).toLocaleString(interfaceLocale())}</strong>
            {topCaller ? (
              <>
                {' '}
                · 最高用量 <strong>{topCaller.label || topCaller.id}</strong>
              </>
            ) : null}
          </span>
        }
      >
        <LightweightTrendChart
          ariaLabel={`${periodLabel}活跃用户趋势`}
          color={primary}
          compact
          data={activePoints}
          height={46}
          mode="area"
          yDomain={activeYDomain}
        />
      </AnalysisChartCard>

      {healthPct == null ? null : (
        <AnalysisChartCard
          loading={loading}
          title={isPlatform ? '平台健康' : '工作区健康'}
          action={
            <Tooltip title="由告警、队列、计量与异常实例综合计算">
              <InfoCircleOutlined />
            </Tooltip>
          }
          total={`${healthPct}%`}
          footer={<span>{summary ? capacityFootnote(summary.capacity) : '等待容量数据'}</span>}
        >
          <Progress
            percent={healthPct}
            showInfo={false}
            strokeColor={{ from: '#108ee9', to: '#87d068' }}
            status={health.tone === 'red' ? 'exception' : 'active'}
          />
        </AnalysisChartCard>
      )}
    </div>
  );
}
