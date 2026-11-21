import { OfficeError, type OfficeChartSeries } from './protocol.js';
import { wrapParagraph } from './render-tree.js';
import type { ChartKind } from './render-chart.js';

export function compactBarLabels(kind: ChartKind, series: OfficeChartSeries[]): boolean {
  const values = series.length === 1 ? series[0]!.values : [];
  return (
    (kind === 'bar' || kind === 'column') &&
    values.length > 0 &&
    values.length <= 8 &&
    values.every((n) => String(n).length <= 8)
  );
}

/** Shared write/preview admission: preserve every label at readable size and
 * reserve real plotting area. Counts alone are not a layout limit. */
export function chartLayout(
  width: number,
  height: number,
  kind: ChartKind,
  title: string | undefined,
  categories: string[],
  series: OfficeChartSeries[],
  showValues = compactBarLabels(kind, series),
  showLegend = series.length > 1 || kind === 'pie' || kind === 'doughnut'
) {
  const wrap = (text: string, available: number, size: number) =>
    wrapParagraph(
      { runs: [{ text, fontSizePt: size }], align: 'left', level: 0 },
      Math.max(1, available),
      []
    ).map((line) => line.join(''));
  const titles = title ? wrap(title, width - 16, 12) : [];
  const circular = kind === 'pie' || kind === 'doughnut';
  if (circular && series.length > 1)
    throw new OfficeError(
      'operationUnsupported',
      `${kind} 图表当前只能绘制一个数据系列；请使用柱形、折线图或拆为多个图表。全部数据已保留，原文件未修改。`
    );
  const legends = showLegend
    ? wrap((circular ? categories : series.map((item) => item.name)).join(' · '), width - 16, 10)
    : [];
  // Keep end labels inside the chart even when an extreme value touches a plot edge.
  const values = showValues ? series.flatMap((item) => item.values) : [];
  const labelSpace = (positive: boolean) =>
    values.reduce(
      (space, value) =>
        value >= 0 === positive ? Math.max(space, String(value).length * 7 + 6) : space,
      0
    );
  const categoryGutter = kind === 'bar' ? Math.min(width * 0.35, 140) : 28;
  const left = categoryGutter + (kind === 'bar' ? labelSpace(false) : 0);
  const right = 10 + (kind === 'bar' ? labelSpace(true) : 0);
  const categoryWidth =
    kind === 'bar' ? categoryGutter - 8 : (width - left - right) / Math.max(1, categories.length);
  const labels = circular ? [] : categories.map((label) => wrap(label, categoryWidth, 9));
  const labelHeight = labels.reduce((max, lines) => Math.max(max, lines.length * 13), 0);
  const top = 8 + titles.length * 17 + (kind === 'column' && labelSpace(true) ? 14 : 0);
  const bottom =
    8 +
    legends.length * 14 +
    (kind === 'bar' ? 0 : labelHeight + 4) +
    (kind === 'column' && labelSpace(false) ? 14 : 0);
  const plotHeight = height - top - bottom,
    plotWidth = width - left - right;
  const groupSize = (kind === 'bar' ? plotHeight : plotWidth) / Math.max(1, categories.length);
  const markSize = groupSize / Math.max(1, series.length + 0.6);
  if (
    plotWidth < 16 ||
    plotHeight < 16 ||
    (!circular && (markSize < 1 || (kind === 'bar' && labelHeight > groupSize)))
  )
    throw new OfficeError(
      'operationInvalid',
      `图表区域为 ${Math.round(width)}×${Math.round(height)}，完整标题、标签和图例排版后可用绘图区为 ${Math.round(plotWidth)}×${Math.round(plotHeight)}，不足以清晰显示当前数据；请扩大图表或拆分图表。内容未截断，原文件未修改。`
    );
  return { titles, legends, labels, left, right, top, bottom, plotWidth, plotHeight };
}
