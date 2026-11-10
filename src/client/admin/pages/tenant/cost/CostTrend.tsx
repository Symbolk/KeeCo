import dayjs from 'dayjs';
import { ListItemButton } from '@keeco/components/basic';
import {
  chartCurrency,
  costUnit,
  formatMoney,
  type CostReport,
  type CostRange
} from './costReport';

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
  const currency = chartCurrency(report.summary);
  const hourly = range.start === range.end;
  const points = new Map(report.trend.map((x) => [x.id, x]));
  const length = hourly ? 24 : dayjs(range.end).diff(dayjs(range.start), 'day') + 1;
  const bars = Array.from({ length }, (_, i) => {
    const id = hourly
      ? range.start + ' ' + String(i).padStart(2, '0') + ':00'
      : dayjs(range.start).add(i, 'day').format('YYYY-MM-DD');
    const row = points.get(id);
    const label = hourly ? id.slice(11) : id.slice(5).replace('-', '/');
    const chartAmount = currency ? row?.costs.find((x) => x.currency === currency) : undefined;
    const others = row?.costs.filter((x) => x.currency !== currency) ?? [];
    const unconverted = new Set(row?.missingRateCurrencies ?? []);
    const otherLabel = others
      .map(
        (item) =>
          formatMoney(item.currency, item.amount) +
          (unconverted.has(item.currency) ? ' 缺少汇率' : '')
      )
      .join(' · ');
    const cost = chartAmount
      ? Number(chartAmount.amount)
      : others.length || row?.missingCost || row?.directBilling
        ? null
        : 0;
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
      otherLabel: metric === 'cost' ? otherLabel : '',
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
        : costUnit(currency);
  return (
    <section aria-label={unit + '趋势'}>
      <div className="keeco-cost-chart-heading">
        <small>{unit}</small>
      </div>
      <div className="keeco-cost-chart-scroll" tabIndex={0} aria-label={unit + '时间序列'}>
        <div className="keeco-cost-chart">
          {bars.map(({ id, label, value, partial, otherLabel }) => {
            const display =
              otherLabel && value === null
                ? otherLabel
                : value === null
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
