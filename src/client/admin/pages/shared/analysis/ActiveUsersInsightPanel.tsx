import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Card, Col, Empty, Pagination, Row, theme } from '@keeco/components/basic';
import { useEffect, useMemo, useState } from 'react';
import type { UsageSummary } from '@keeco/shared/api';
import {
  activityHeatLevel,
  activityHeatRatio,
  activeUserCallVolumeRanking,
  activeUserTrendPoints,
  sparklineYDomain,
  type TrendChartMode
} from './analysisMetrics';
import { LightweightTrendChart } from './LightweightCharts';
import {
  type AnalysisRangeValue,
  type AnalysisSpecialPeriod,
  analysisBucketGrainLabel,
  analysisPeriodLabel,
  analysisTrendInterval
} from './analysisTimeRange';

const RANK_PAGE_SIZE = 7;

export function ActiveUsersInsightPanel({
  range,
  period,
  loading,
  usage,
  chartMode = 'column'
}: {
  range: AnalysisRangeValue;
  period?: AnalysisSpecialPeriod;
  loading?: boolean;
  usage?: UsageSummary;
  chartMode?: TrendChartMode;
}) {
  const { token } = theme.useToken();
  const colorPrimary = token.colorPrimary || '#3264d6';
  const periodLabel = analysisPeriodLabel(range, period);
  const grainLabel = analysisBucketGrainLabel(range, period);
  const interval = analysisTrendInterval(range, period);
  const [page, setPage] = useState(1);

  const points = useMemo(
    () => activeUserTrendPoints(usage?.trend ?? [], interval, range),
    [interval, range, usage?.trend]
  );
  const yDomain = useMemo(() => sparklineYDomain(points), [points]);
  const ranking = useMemo(() => activeUserCallVolumeRanking(usage), [usage]);
  const heatMax = ranking[0]?.total ?? 0;

  useEffect(() => {
    setPage(1);
  }, [period, range, usage?.from, usage?.to, ranking.length]);

  const pageCount = Math.max(1, Math.ceil(ranking.length / RANK_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * RANK_PAGE_SIZE;
  const pageItems = ranking.slice(pageStart, pageStart + RANK_PAGE_SIZE);

  return (
    <Card
      className="analysis-sales-card"
      loading={loading}
      variant="borderless"
      title={`${periodLabel}活跃用户`}
      extra={<span className="analysis-card-extra-hint">{grainLabel}去重</span>}
      bodySpacing={loading ? 'standard' : 'none'}
      style={{ marginTop: 24 }}
    >
      <Row>
        <Col xl={16} lg={12} md={12} sm={24} xs={24}>
          <div className="analysis-sales-bar">
            <LightweightTrendChart
              ariaLabel={`${periodLabel}活跃用户趋势`}
              color={colorPrimary}
              data={points}
              heatEncode={chartMode === 'column' || chartMode === 'both'}
              height={300}
              mode={chartMode}
              valueFormatter={(value) => `${value.toLocaleString(interfaceLocale())} 位`}
              yDomain={yDomain}
            />
          </div>
        </Col>
        <Col xl={8} lg={12} md={12} sm={24} xs={24}>
          <div
            className={[
              'analysis-sales-rank',
              ranking.length === 0 ? 'analysis-sales-rank-empty' : ''
            ]
              .filter(Boolean)
              .join(' ')}
            style={{ ['--analysis-heat-color' as string]: colorPrimary }}
          >
            <h4 className="analysis-ranking-title">活跃度排行</h4>
            {ranking.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无活跃用户" />
            ) : (
              <>
                <ul className="analysis-ranking-list analysis-ranking-list-heat">
                  {pageItems.map((item, index) => {
                    const rank = pageStart + index + 1;
                    const level = activityHeatLevel(item.total, heatMax);
                    const ratio = activityHeatRatio(item.total, heatMax);
                    return (
                      <li key={item.id}>
                        <span
                          className={[
                            'analysis-ranking-number',
                            rank <= 3 ? 'analysis-ranking-number-active' : ''
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        >
                          {rank}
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
                {ranking.length > RANK_PAGE_SIZE ? (
                  <Pagination
                    aria-label="活跃度排行分页"
                    align="end"
                    className="analysis-ranking-pagination"
                    current={currentPage}
                    pageSize={RANK_PAGE_SIZE}
                    size="small"
                    simple
                    total={ranking.length}
                    onChange={setPage}
                  />
                ) : null}
              </>
            )}
          </div>
        </Col>
      </Row>
    </Card>
  );
}
