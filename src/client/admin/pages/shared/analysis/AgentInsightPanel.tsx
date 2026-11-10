import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Card, Col, Empty, Row, Table, Typography } from '@keeco/components/basic';
import { useMemo } from 'react';
import type { UsageSummary } from '@keeco/shared/api';
import { formatTokens } from '@keeco/shared/domain';
import {
  type AnalysisTrendMetric,
  agentActivityCount,
  formatMetricValue,
  pieFromBreakdown,
  rankBreakdown,
  sumBreakdown
} from './analysisMetrics';
import {
  type AnalysisRangeValue,
  type AnalysisSpecialPeriod,
  analysisPeriodLabel
} from './analysisTimeRange';
import { LightweightDonutChart } from './LightweightCharts';

const { Text } = Typography;

export function AgentInsightPanel({
  range,
  period,
  loading,
  usage,
  metric = 'tokens'
}: {
  range: AnalysisRangeValue;
  period?: AnalysisSpecialPeriod;
  loading?: boolean;
  usage?: UsageSummary;
  metric?: AnalysisTrendMetric;
}) {
  const periodLabel = analysisPeriodLabel(range, period);
  const agents = usage?.byAgent ?? [];
  const ranking = useMemo(() => rankBreakdown(agents, metric, 10), [agents, metric]);
  const pieData = useMemo(() => pieFromBreakdown(agents, metric, 8), [agents, metric]);
  const activeAgents = agentActivityCount(usage);
  const totalRequests = sumBreakdown(agents, 'requests');
  const totalTokens = sumBreakdown(agents, 'tokens');
  const top = ranking[0];

  return (
    <Row gutter={24} style={{ marginTop: 24 }}>
      <Col xl={12} lg={24} md={24} sm={24} xs={24} style={{ marginBottom: 24 }}>
        <Card
          loading={loading}
          variant="borderless"
          className="analysis-side-card"
          title={`${periodLabel}智能体数据`}
          style={{ height: '100%' }}
        >
          <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
            <Col sm={8} xs={12}>
              <Text type="secondary">活跃智能体</Text>
              <div className="analysis-number-info">
                <strong>{activeAgents.toLocaleString(interfaceLocale())}</strong>
                <span>有调用的智能体数</span>
              </div>
            </Col>
            <Col sm={8} xs={12}>
              <Text type="secondary">调用量</Text>
              <div className="analysis-number-info">
                <strong>{totalRequests.toLocaleString(interfaceLocale())}</strong>
                <span>智能体合计请求</span>
              </div>
            </Col>
            <Col sm={8} xs={24}>
              <Text type="secondary">Token</Text>
              <div className="analysis-number-info">
                <strong>{formatTokens(totalTokens)}</strong>
                <span>{top ? `最高：${top.title}` : '暂无智能体用量'}</span>
              </div>
            </Col>
          </Row>

          <Table
            size="small"
            rowKey="id"
            tableLayout="fixed"
            pagination={{ pageSize: 5, style: { marginBottom: 0 } }}
            locale={{ emptyText: '暂无智能体用量' }}
            dataSource={ranking}
            columns={[
              {
                title: '排名',
                width: '14%',
                render: (_value, _record, index) => index + 1
              },
              {
                title: '智能体',
                dataIndex: 'title',
                ellipsis: true
              },
              {
                title: '用量',
                dataIndex: 'display',
                width: '28%',
                align: 'right'
              },
              {
                title: '占比',
                width: '18%',
                align: 'right',
                render: (_value, record) => {
                  const total = ranking.reduce((acc, item) => acc + item.total, 0);
                  if (total <= 0) return '—';
                  return `${Math.round((record.total / total) * 1000) / 10}%`;
                }
              }
            ]}
          />
        </Card>
      </Col>

      <Col xl={12} lg={24} md={24} sm={24} xs={24} style={{ marginBottom: 24 }}>
        <Card
          loading={loading}
          variant="borderless"
          className="analysis-side-card"
          title="智能体构成"
          style={{ height: '100%' }}
        >
          <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
            {metricLabel(metric)}
          </Text>
          {pieData.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无智能体构成数据" />
          ) : (
            <LightweightDonutChart
              ariaLabel="智能体构成"
              data={pieData}
              valueFormatter={(value) => formatMetricValue(value, metric)}
            />
          )}
        </Card>
      </Col>
    </Row>
  );
}

function metricLabel(metric: AnalysisTrendMetric) {
  switch (metric) {
    case 'cost':
      return '成本';
    case 'requests':
      return '调用量';
    case 'tokens':
    default:
      return 'Token';
  }
}
