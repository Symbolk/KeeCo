import { Card, Skeleton } from '@keeco/components/basic';
import type { ReactNode } from 'react';

export interface AnalysisChartCardProps {
  title: string;
  action?: ReactNode;
  total: ReactNode;
  footer?: ReactNode;
  loading?: boolean;
  contentHeight?: number;
  children?: ReactNode;
}

/** Pro ChartCard-shaped metric tile for the analysis homepage. */
export function AnalysisChartCard({
  title,
  action,
  total,
  footer,
  loading,
  contentHeight = 46,
  children
}: AnalysisChartCardProps) {
  return (
    <Card
      className="analysis-chart-card"
      variant="borderless"
      loading={loading}
      styles={{ body: { padding: 20 } }}
    >
      <div className="analysis-chart-card-meta">
        <span className="analysis-chart-card-title">{title}</span>
        {action}
      </div>
      <div className="analysis-chart-card-total">
        {loading ? <Skeleton.Input active size="small" /> : total}
      </div>
      <div className="analysis-chart-card-content" style={{ height: contentHeight }}>
        {children}
      </div>
      {footer ? <div className="analysis-chart-card-footer">{footer}</div> : null}
    </Card>
  );
}
