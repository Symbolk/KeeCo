import { Card, Checkbox, Col, Empty, Row, Tabs, theme } from '@keeco/components/basic';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { UsageSummary } from '@keeco/shared/api';
import {
  type AnalysisPoint,
  type AnalysisScope,
  type AnalysisTrendMetric,
  type TrendChartMode,
  type TrendChartType,
  activityHeatLevel,
  activityHeatRatio,
  formatAxisValue,
  formatMetricValue,
  rankBreakdown,
  rankingSource,
  resolveTrendChartMode,
  sparklineYDomain,
  trendToPoints
} from './analysisMetrics';
import type { AnalysisRangeValue, AnalysisTrendInterval } from './analysisTimeRange';
import { LightweightTrendChart } from './LightweightCharts';

const metricTabs: Array<{ key: AnalysisTrendMetric; labelKey: string; fallback: string }> = [
  { key: 'requests', labelKey: 'common.dateMetricRequests', fallback: '调用量' },
  { key: 'tokens', labelKey: 'common.tokens', fallback: 'Token' },
  { key: 'cost', labelKey: 'common.cost', fallback: '成本' }
];

const chartTypeOptions: Array<{ label: string; value: TrendChartType }> = [
  { label: '柱状图', value: 'column' },
  { label: '面积图', value: 'area' }
];

export function UsageTrendRankCard({
  scope,
  loading,
  usage,
  metric,
  interval = 'day',
  range,
  chartTypes,
  onChartTypesChange,
  onMetricChange
}: {
  scope: AnalysisScope;
  loading?: boolean;
  usage?: UsageSummary;
  metric: AnalysisTrendMetric;
  interval?: AnalysisTrendInterval;
  range?: AnalysisRangeValue;
  chartTypes: TrendChartType[];
  onChartTypesChange: (types: TrendChartType[]) => void;
  onMetricChange: (metric: AnalysisTrendMetric) => void;
}) {
  const { t, i18n } = useTranslation();
  const { token } = theme.useToken();
  const trend = usage?.trend ?? [];
  const points = useMemo(
    () => trendToPoints(trend, metric, interval, range),
    [interval, metric, range, trend]
  );
  const yDomain = useMemo(() => sparklineYDomain(points), [points]);
  const { items: rankItems, title: rankingTitle } = useMemo(
    () => rankingSource(usage, scope),
    [scope, usage]
  );
  const ranking = useMemo(() => rankBreakdown(rankItems, metric, 7), [metric, rankItems]);
  const heatMax = ranking[0]?.total ?? 0;
  const colorPrimary = token.colorPrimary || '#7c3aed';
  const activeMetric = metricTabs.find((tab) => tab.key === metric);
  const activeLabel = activeMetric
    ? t(activeMetric.labelKey, { defaultValue: activeMetric.fallback })
    : t('common.dateMetricRequests', { defaultValue: '调用量' });
  const chartMode = resolveTrendChartMode(chartTypes);

  return (
    <Card
      className="analysis-sales-card"
      loading={loading}
      variant="borderless"
      styles={{ body: { padding: loading ? 24 : 0 } }}
    >
      <Tabs
        key={i18n.language}
        className="analysis-sales-tabs"
        size="large"
        activeKey={metric}
        onChange={(key) => onMetricChange(key as AnalysisTrendMetric)}
        tabBarStyle={{ marginBottom: 24, paddingInline: 24 }}
        tabBarExtraContent={
          <Checkbox.Group
            className="analysis-chart-type-switch"
            options={chartTypeOptions}
            value={chartTypes}
            onChange={(values) => {
              if (values.length === 0) return;
              onChartTypesChange(values as TrendChartType[]);
            }}
          />
        }
        items={metricTabs.map((tab) => ({
          key: tab.key,
          label: t(tab.labelKey, { defaultValue: tab.fallback }),
          children: null
        }))}
      />
      <Row>
        <Col xl={16} lg={12} md={12} sm={24} xs={24}>
          <div className="analysis-sales-bar">
            <TrendChart
              points={points}
              yDomain={yDomain}
              colorPrimary={colorPrimary}
              activeLabel={activeLabel}
              metric={metric}
              chartMode={chartMode}
            />
          </div>
        </Col>
        <Col xl={8} lg={12} md={12} sm={24} xs={24}>
          <div
            className="analysis-sales-rank"
            style={{ ['--analysis-heat-color' as string]: colorPrimary }}
          >
            <h4 className="analysis-ranking-title">{rankingTitle}</h4>
            {ranking.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无排行数据" />
            ) : (
              <ul className="analysis-ranking-list analysis-ranking-list-heat">
                {ranking.map((item, index) => {
                  const level = activityHeatLevel(item.total, heatMax);
                  const ratio = activityHeatRatio(item.total, heatMax);
                  return (
                    <li key={item.id}>
                      <span
                        className={[
                          'analysis-ranking-number',
                          index < 3 ? 'analysis-ranking-number-active' : ''
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {index + 1}
                      </span>
                      <div className="analysis-ranking-main">
                        <span className="analysis-ranking-name" title={item.title}>
                          {item.title}
                        </span>
                        <div
                          aria-hidden
                          className={`analysis-ranking-heat analysis-ranking-heat-level-${level}`}
                        >
                          <span
                            className="analysis-ranking-heat-fill"
                            style={{ width: `${Math.max(6, ratio * 100)}%` }}
                          />
                        </div>
                      </div>
                      <span className="analysis-ranking-value">{item.display}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Col>
      </Row>
    </Card>
  );
}

function TrendChart({
  points,
  yDomain,
  colorPrimary,
  activeLabel,
  metric,
  chartMode
}: {
  points: AnalysisPoint[];
  yDomain: [number, number];
  colorPrimary: string;
  activeLabel: string;
  metric: AnalysisTrendMetric;
  chartMode: TrendChartMode;
}) {
  return (
    <LightweightTrendChart
      ariaLabel={`${activeLabel}趋势`}
      axisFormatter={(value) => formatAxisValue(value, metric)}
      color={colorPrimary}
      data={points}
      heatEncode={chartMode === 'column' || chartMode === 'both'}
      height={300}
      mode={chartMode}
      valueFormatter={(value) => formatMetricValue(value, metric)}
      yDomain={yDomain}
    />
  );
}
