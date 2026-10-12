import { useEffect, useRef } from 'react';
import { init, use, type EChartsCoreOption } from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { SurfaceComponent } from '../session/types';

use([
  BarChart,
  LineChart,
  PieChart,
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  SVGRenderer
]);
type Chart = Extract<SurfaceComponent, { component: 'chart' }>;

/** Plot the supplied coordinates only. Keep a numeric table alongside the
 * chart so no value depends on interpreting a mark or a hover tooltip. */
export default function SurfaceChart({ chartKind, series }: Chart) {
  const host = useRef<HTMLDivElement>(null);
  const hasData = series.some((entry) => entry.points.length > 0);
  const invalidPie =
    chartKind === 'pie' && series.some((entry) => entry.points.some((p) => p.y < 0));
  const height = chartKind === 'pie' ? Math.max(300, Math.ceil(series.length / 2) * 260) : 320;
  useEffect(() => {
    const element = host.current;
    if (!element || !hasData || invalidPie) return;
    const chart = init(element, undefined, {
      renderer: 'svg',
      width: element.clientWidth || 640,
      height
    });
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
    chart.setOption(option);
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => chart.resize({ width: element.clientWidth || 640, height }));
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      chart.dispose();
    };
  }, [chartKind, series, hasData, invalidPie, height]);
  return (
    <div className="sess-surface-chart">
      {hasData && !invalidPie ? (
        <div
          ref={host}
          role="img"
          aria-label={`${chartKind === 'line' ? '折线图' : chartKind === 'bar' ? '柱状图' : '饼图'}，${series.length} 组数据`}
          style={{ width: '100%', height }}
        />
      ) : (
        <p role="status">{invalidPie ? '饼图无法表示负值，请查看原始数据。' : '暂无图表数据。'}</p>
      )}
      <details>
        <summary>查看图表数据</summary>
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
      </details>
    </div>
  );
}
