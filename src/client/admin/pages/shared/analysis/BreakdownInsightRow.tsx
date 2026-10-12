import { Card, Col, Empty, Row, Segmented, Table, Typography } from '@keeco/components/basic';
import { useMemo, useState } from 'react';
import type { UsageBreakdown, UsageSummary } from '@keeco/shared/api';
import {
  type AnalysisTrendMetric,
  formatMetricValue,
  pieFromBreakdown,
  rankBreakdown
} from './analysisMetrics';
import { LightweightDonutChart } from './LightweightCharts';

const { Text } = Typography;

type BreakdownDim = 'model' | 'provider' | 'status';

export function BreakdownInsightRow({
  loading,
  usage,
  metric = 'tokens'
}: {
  loading?: boolean;
  usage?: UsageSummary;
  metric?: AnalysisTrendMetric;
}) {
  const [dim, setDim] = useState<BreakdownDim>('model');
  const source = pickBreakdown(usage, dim);
  const tableRows = useMemo(() => rankBreakdown(source, metric, 10), [metric, source]);
  const pieData = useMemo(() => pieFromBreakdown(source, metric, 8), [metric, source]);
  const top = tableRows[0];
  const second = tableRows[1];
  const dimOptions = buildDimOptions(usage);

  return (
    <Row gutter={24} style={{ marginTop: 24 }}>
      <Col xl={12} lg={24} md={24} sm={24} xs={24} style={{ marginBottom: 24 }}>
        <Card
          loading={loading}
          variant="borderless"
          className="analysis-side-card"
          title="重点模型与调用方"
          style={{ height: '100%' }}
        >
          <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
            <Col sm={12} xs={24}>
              <Text type="secondary">Top 用量</Text>
              <div className="analysis-number-info">
                <strong>{top?.title ?? '—'}</strong>
                <span>{top ? top.display : '暂无数据'}</span>
              </div>
            </Col>
            <Col sm={12} xs={24}>
              <Text type="secondary">次席用量</Text>
              <div className="analysis-number-info">
                <strong>{second?.title ?? '—'}</strong>
                <span>{second ? second.display : '暂无数据'}</span>
              </div>
            </Col>
          </Row>
          <Table
            size="small"
            rowKey="id"
            tableLayout="fixed"
            pagination={{ pageSize: 5, style: { marginBottom: 0 } }}
            locale={{ emptyText: '暂无用量明细' }}
            dataSource={tableRows}
            columns={[
              {
                title: '排名',
                width: '14%',
                render: (_value, _record, index) => index + 1
              },
              {
                title: '名称',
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
                  const total = tableRows.reduce((acc, item) => acc + item.total, 0);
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
          title="用量构成"
          style={{ height: '100%' }}
          extra={
            <Segmented
              size="middle"
              value={dim}
              onChange={(value) => setDim(value as BreakdownDim)}
              options={dimOptions}
            />
          }
        >
          <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
            {metricLabel(metric)}
          </Text>
          {pieData.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无构成数据" />
          ) : (
            <LightweightDonutChart
              ariaLabel={`${metricLabel(metric)}用量构成`}
              data={pieData}
              valueFormatter={(value) => formatMetricValue(value, metric)}
            />
          )}
        </Card>
      </Col>
    </Row>
  );
}

function pickBreakdown(usage: UsageSummary | undefined, dim: BreakdownDim): UsageBreakdown[] {
  if (!usage) return [];
  switch (dim) {
    case 'provider':
      return usage.byProvider ?? [];
    case 'status':
      return usage.byStatus ?? [];
    case 'model':
    default:
      return usage.byModel ?? [];
  }
}

function buildDimOptions(usage?: UsageSummary) {
  const options: Array<{ label: string; value: BreakdownDim }> = [
    { label: '按模型', value: 'model' }
  ];
  if ((usage?.byProvider?.length ?? 0) > 0) {
    options.push({ label: '按提供商', value: 'provider' });
  }
  if ((usage?.byStatus?.length ?? 0) > 0) {
    options.push({ label: '按状态', value: 'status' });
  }
  return options;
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
