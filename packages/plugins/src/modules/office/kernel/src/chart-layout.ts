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

export interface ChartAxisScale {
  min: number;
  max: number;
  ticks: number[];
}

function niceAxisStep(range: number): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const exponent = Math.floor(Math.log10(range));
  const fraction = range / 10 ** exponent;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return niceFraction * 10 ** exponent;
}

/** Smallest "nice" step at least as large as value, using 1/2/2.5/5/10. */
function niceStepAtLeast(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  const fraction = value / base;
  const niceFraction =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return niceFraction * base;
}

export function chartAxisScale(
  values: number[],
  axis?: { min?: number | undefined; max?: number | undefined; majorUnit?: number | undefined }
): ChartAxisScale {
  let dataMin = 0;
  let dataMax = 0;
  for (const value of values) {
    dataMin = Math.min(dataMin, value);
    dataMax = Math.max(dataMax, value);
  }
  let min = axis?.min ?? dataMin;
  let max = axis?.max ?? dataMax;
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = min + 1;
  if (min === max) max = min + 1;
  const magnitude = Math.max(Math.abs(min), Math.abs(max)) || 1;
  const span = max - min;
  const autoStep = Number.isFinite(span)
    ? niceAxisStep(Math.max(1e-6, span / 4))
    : niceAxisStep(Math.max(1e-6, (max / magnitude - min / magnitude) / 4)) * magnitude;
  let step = axis?.majorUnit && axis.majorUnit > 0 ? axis.majorUnit : autoStep;
  if (!Number.isFinite(step) || step <= 0) step = autoStep;
  if (axis?.min === undefined && axis?.max === undefined && dataMin >= 0) {
    // PowerPoint's automatic value axis targets about seven major ticks and
    // keeps roughly 5% headroom above the largest value before rounding up.
    const autoMax = dataMax > 0 ? dataMax : 1;
    step =
      axis?.majorUnit && axis.majorUnit > 0
        ? axis.majorUnit
        : niceStepAtLeast(Math.max(1e-6, autoMax / 7));
    min = 0;
    const headroom = autoMax > Number.MAX_VALUE / 1.05 ? autoMax : autoMax * 1.05;
    max = Math.ceil(headroom / step) * step;
  } else {
    if (axis?.min === undefined) min = Math.floor(min / step) * step;
    if (axis?.max === undefined) max = Math.ceil(max / step) * step;
  }
  if (max <= min) max = min + step;
  // Guard against a hostile majorUnit that would emit millions of SVG nodes.
  if (!Number.isFinite((max - min) / step) || (max - min) / step > 200) step = autoStep;
  if (!Number.isFinite((max - min) / step) || (max - min) / step > 200)
    step = Math.max(magnitude / 200, 1e-6);
  const ticks: number[] = [];
  for (let value = min; value <= max + step * 1e-6 && ticks.length < 200; value += step) {
    ticks.push(Number(value.toFixed(6)));
  }
  if (ticks.length < 200 && ticks.at(-1)! < max - 1e-6) ticks.push(Number(max.toFixed(6)));
  return { min, max, ticks };
}

export function formatChartAxisValue(value: number): string {
  return String(Number(value.toFixed(6)));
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
  showLegend = series.length > 1 || kind === 'pie' || kind === 'doughnut',
  axisScale?: ChartAxisScale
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
  const axisLabels = circular ? [] : (axisScale?.ticks.map(formatChartAxisValue) ?? []);
  const axisLabelWidth = axisLabels.reduce((max, label) => Math.max(max, label.length * 7 + 6), 0);
  const left =
    kind === 'bar'
      ? categoryGutter + labelSpace(false)
      : Math.max(categoryGutter, axisLabelWidth + 12);
  const right = 10 + (kind === 'bar' ? labelSpace(true) : 0);
  const categoryWidth =
    kind === 'bar' ? categoryGutter - 8 : (width - left - right) / Math.max(1, categories.length);
  const labels = circular ? [] : categories.map((label) => wrap(label, categoryWidth, 9));
  const labelHeight = labels.reduce((max, lines) => Math.max(max, lines.length * 13), 0);
  const top = 8 + titles.length * 17 + (kind === 'column' && labelSpace(true) ? 14 : 0);
  const bottom =
    8 +
    legends.length * 14 +
    (kind === 'bar' ? (axisLabels.length ? 16 : 0) : labelHeight + 4) +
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
