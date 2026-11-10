import { useState } from 'react';
import dayjs from 'dayjs';
import { ListItemButton, Select } from '@keeco/components/basic';
import type { CostReport, CostRange } from './costReport';

export type CostMetric = 'tokens' | 'cost' | 'requests';

export function CostTrend({
  report,
  range,
  metric,
  onDay
}: {
  report: CostReport;
  range: CostRange;
  metric: CostMetric;
  onDay: (day: string) => void;
}) {
  const [selected, setSelected] = useState('CNY');
  const currencies = report.summary?.costs.map((x) => x.currency) ?? [];
  const currency = currencies.includes(selected) ? selected : currencies[0];
  const hourly = range.start === range.end;
  const points = new Map(report.trend.map((x) => [x.id, x]));
  const length = hourly ? 24 : dayjs(range.end).diff(dayjs(range.start), 'day') + 1;
  const bars = Array.from({ length }, (_, i) => {
    const id = hourly
      ? range.start + ' ' + String(i).padStart(2, '0') + ':00'
      : dayjs(range.start).add(i, 'day').format('YYYY-MM-DD');
    const row = points.get(id);
    const label = hourly ? id.slice(11) : id.slice(5).replace('-', '/');
    const amount = row?.costs.find((x) => x.currency === currency);
    const cost = amount ? Number(amount.amount) : row?.missingCost || row?.directBilling ? null : 0;
    const value =
      metric === 'cost'
        ? cost
        : metric === 'requests'
          ? (row?.requests ?? 0)
          : row
            ? row.tokens
            : 0;
    return {
      id,
      label,
      value,
      partial: metric === 'cost' ? row?.missingCost : metric === 'tokens' ? row?.missingTokens : 0
    };
  });
  const peak = bars.reduce((max, x) => Math.max(max, x.value ?? 0), 0);
  const divisor = metric === 'tokens' && peak >= 10000 ? 1000 : 1;
  const unit =
    metric === 'tokens'
      ? divisor === 1000
        ? 'Tokens · 千'
        : 'Tokens'
      : metric === 'requests'
        ? '请求数'
        : (currency ?? '费用');
  return (
    <section aria-label={unit + '趋势'}>
      <div className="keeco-cost-chart-heading">
        <small>{unit}</small>
        {metric === 'cost' && currencies.length > 1 && (
          <Select
            aria-label="趋势币种"
            size="small"
            value={currency}
            onChange={setSelected}
            options={currencies.map((value) => ({ value, label: value }))}
          />
        )}
      </div>
      <div className="keeco-cost-chart-scroll" tabIndex={0} aria-label={unit + '时间序列'}>
        <div className="keeco-cost-chart">
          {bars.map(({ id, label, value, partial }) => {
            const display =
              value === null
                ? '未返回'
                : (value / divisor).toLocaleString('zh-CN', { maximumFractionDigits: 6 });
            const title = id + ' ' + unit + ' ' + display + (partial ? '（部分）' : '');
            const content = (
              <span className="keeco-cost-column-content">
                <span className="keeco-cost-column-value">
                  {display}
                  {partial ? '*' : ''}
                </span>
                <span
                  className="keeco-cost-column-bar"
                  style={{ height: ((value ?? 0) / (peak || 1)) * 74 + '%' }}
                />
                <span className="keeco-cost-column-label">{label}</span>
              </span>
            );
            return hourly ? (
              <div className="keeco-cost-column" key={id} title={title}>
                {content}
              </div>
            ) : (
              <ListItemButton
                key={id}
                variant="cell"
                className="keeco-cost-column"
                title={title}
                aria-label={title + ' 查看当日'}
                onClick={() => onDay(id)}
              >
                {content}
              </ListItemButton>
            );
          })}
        </div>
      </div>
    </section>
  );
}
