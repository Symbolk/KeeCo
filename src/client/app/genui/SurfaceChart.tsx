import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import {
  ChartCanvas as SharedChartCanvas,
  type EChartsCoreOption
} from '@keeco/components/advanced/ChartCanvas';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { useMemo } from 'react';
import type { SurfaceComponent } from '../session/types';

type Chart = Extract<SurfaceComponent, { component: 'chart' }>;

/** Plot the supplied coordinates only. Keep a numeric table alongside the
 * chart so no value depends on interpreting a mark or a hover tooltip. */
export default function SurfaceChart({ chartKind, series }: Chart) {
  const hasData = series.some((entry) => entry.points.length > 0);
  const invalidPie =
    chartKind === 'pie' && series.some((entry) => entry.points.some((p) => p.y < 0));
  const height = chartKind === 'pie' ? Math.max(300, Math.ceil(series.length / 2) * 260) : 320;
  const option = useMemo<EChartsCoreOption>(() => {
    const option: EChartsCoreOption = {
      animation: false,
      aria: { enabled: true },
      tooltip: { trigger: chartKind === 'pie' ? 'item' : 'axis', confine: true },
      legend: { type: 'scroll', bottom: 0 },
      ...(chartKind === 'pie'
        ? {}
        : {
            grid: { top: 24, left: 50, right: 24, bottom: 55, containLabel: true },
            xAxis: { type: 'value' },
            yAxis: { type: 'value' }
          }),
      series: series.map((entry, index) =>
        chartKind === 'pie'
          ? {
              name: entry.name,
              type: 'pie',
              radius: 80,
              center: [
                series.length === 1 ? '50%' : index % 2 === 0 ? '25%' : '75%',
                120 + Math.floor(index / 2) * 260
              ],
              data: entry.points.map((point) => ({
                name: `${entry.name} · ${point.x}`,
                value: point.y
              }))
            }
          : {
              name: entry.name,
              type: chartKind,
              data: entry.points.map((point) => [point.x, point.y])
            }
      )
    };
    return option;
  }, [chartKind, series]);
  return (
    <div className="sess-surface-chart">
      {hasData && !invalidPie ? (
        <SharedChartCanvas
          option={option}
          height={height}
          ariaLabel={`${chartKind === 'line' ? '折线图' : chartKind === 'bar' ? '柱状图' : '饼图'}，${series.length} 组数据`}
        />
      ) : (
        <StatusNotice as="p" tone={invalidPie ? 'warning' : 'neutral'} role="status">
          {invalidPie ? '饼图无法表示负值，请查看原始数据。' : '暂无图表数据。'}
        </StatusNotice>
      )}
      <Disclosure>
        <Disclosure.Summary>查看图表数据</Disclosure.Summary>
        <table className="sess-surface-table">
          <thead>
            <tr>
              <th>系列</th>
              <th>x</th>
              <th>y</th>
            </tr>
          </thead>
          <tbody>
            {series.flatMap((entry, seriesIndex) =>
              entry.points.map((point, index) => (
                <tr key={`${seriesIndex}:${index}`}>
                  <th scope="row">{entry.name}</th>
                  <td>{point.x}</td>
                  <td>{point.y}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Disclosure>
    </div>
  );
}
