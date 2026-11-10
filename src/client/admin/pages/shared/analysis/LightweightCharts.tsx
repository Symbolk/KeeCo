import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { useId, useState } from 'react';

export interface LightweightChartPoint {
  x: string;
  y: number;
}

type TrendMode = 'column' | 'area' | 'both';

export function LightweightTrendChart({
  ariaLabel,
  color,
  compact = false,
  data,
  height = 300,
  heatEncode = false,
  mode = 'column',
  valueFormatter = defaultValueFormatter,
  axisFormatter = compactAxisValue,
  yDomain
}: {
  ariaLabel: string;
  color: string;
  compact?: boolean;
  data: LightweightChartPoint[];
  height?: number;
  /** Map column opacity to value / max for a heat-like intensity read. */
  heatEncode?: boolean;
  mode?: TrendMode;
  valueFormatter?: (value: number) => string;
  /** Y-axis tick formatter. Defaults to count-style compact labels. */
  axisFormatter?: (value: number) => string;
  yDomain?: [number, number];
}) {
  const gradientId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const width = 1000;
  const chartHeight = Math.max(height, compact ? 46 : 180);
  const margin = compact
    ? { top: 3, right: 3, bottom: 3, left: 3 }
    : { top: 18, right: 18, bottom: 42, left: 64 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = chartHeight - margin.top - margin.bottom;
  const domainMin = Math.min(0, yDomain?.[0] ?? 0);
  const observedMax = Math.max(0, ...data.map((point) => finiteNumber(point.y)));
  const domainMax = Math.max(domainMin + 1, yDomain?.[1] ?? observedMax, observedMax);
  const baselineY = margin.top + plotHeight;
  const slotWidth = data.length > 0 ? plotWidth / data.length : plotWidth;
  const barWidth = Math.min(compact ? 22 : 40, Math.max(2, slotWidth * 0.58));
  const coordinates = data.map((point, index) => ({
    ...point,
    value: finiteNumber(point.y),
    cx: margin.left + slotWidth * (index + 0.5),
    cy: valueY(finiteNumber(point.y), domainMin, domainMax, margin.top, plotHeight)
  }));
  const linePath = coordinates
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.cx} ${point.cy}`)
    .join(' ');
  const areaPath = coordinates.length
    ? `M ${coordinates[0].cx} ${baselineY} ${linePath} L ${coordinates.at(-1)?.cx ?? 0} ${baselineY} Z`
    : '';
  const gridTicks = compact ? [] : [0, 0.25, 0.5, 0.75, 1];
  const labelEvery = Math.max(1, Math.ceil(data.length / 7));
  const active = activeIndex == null ? null : (coordinates[activeIndex] ?? null);

  return (
    <div
      aria-label={ariaLabel}
      className={['analysis-light-chart-wrap', compact ? 'analysis-light-chart-wrap-compact' : '']
        .filter(Boolean)
        .join(' ')}
      role="img"
      onMouseLeave={() => setActiveIndex(null)}
      onBlurCapture={() => setActiveIndex(null)}
    >
      <svg
        aria-hidden
        className={['analysis-light-chart', compact ? 'analysis-light-chart-compact' : '']
          .filter(Boolean)
          .join(' ')}
        height={chartHeight}
        preserveAspectRatio="none"
        viewBox={`0 0 ${width} ${chartHeight}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.34" />
            <stop offset="100%" stopColor={color} stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {gridTicks.map((tick) => {
          const y = margin.top + plotHeight * tick;
          const value = domainMax - (domainMax - domainMin) * tick;
          return (
            <g key={tick}>
              <line
                className="analysis-light-chart-grid"
                x1={margin.left}
                x2={width - margin.right}
                y1={y}
                y2={y}
              />
              <text
                className="analysis-light-chart-axis-label"
                textAnchor="end"
                x={margin.left - 10}
                y={y + 4}
              >
                {axisFormatter(value)}
              </text>
            </g>
          );
        })}

        {(mode === 'area' || mode === 'both') && areaPath ? (
          <path data-chart-area d={areaPath} fill={`url(#${gradientId})`} stroke="none" />
        ) : null}

        {mode === 'column' || mode === 'both'
          ? coordinates.map((point) => {
              const barHeight = Math.max(1, baselineY - point.cy);
              const baseOpacity = mode === 'both' ? 0.72 : 0.9;
              const heatOpacity = heatEncode
                ? 0.22 + 0.68 * (observedMax > 0 ? point.value / observedMax : 0)
                : baseOpacity;
              return (
                <rect
                  key={`bar-${point.x}`}
                  data-chart-bar={point.x}
                  fill={color}
                  height={barHeight}
                  opacity={heatEncode ? heatOpacity : baseOpacity}
                  rx={compact ? 1.5 : 3}
                  width={barWidth}
                  x={point.cx - barWidth / 2}
                  y={baselineY - barHeight}
                />
              );
            })
          : null}

        {(mode === 'area' || mode === 'both') && linePath ? (
          <>
            <path
              d={linePath}
              fill="none"
              stroke={color}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={compact ? 2.5 : 3}
              vectorEffect="non-scaling-stroke"
            />
            {coordinates.map((point) => (
              <circle
                key={`point-${point.x}`}
                cx={point.cx}
                cy={point.cy}
                fill={color}
                r={compact ? 2 : 3}
              />
            ))}
          </>
        ) : null}

        {active ? (
          <g className="analysis-light-chart-active" pointerEvents="none">
            <line
              stroke={color}
              strokeOpacity="0.35"
              strokeWidth={compact ? 1.5 : 2}
              vectorEffect="non-scaling-stroke"
              x1={active.cx}
              x2={active.cx}
              y1={margin.top}
              y2={baselineY}
            />
            <circle
              cx={active.cx}
              cy={active.cy}
              fill="var(--keeco-color-bg-container)"
              r={compact ? 3.5 : 5}
              stroke={color}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ) : null}

        {!compact
          ? coordinates.map((point, index) =>
              index % labelEvery === 0 || index === coordinates.length - 1 ? (
                <text
                  key={`label-${point.x}`}
                  className="analysis-light-chart-axis-label"
                  textAnchor="middle"
                  x={point.cx}
                  y={chartHeight - 14}
                >
                  {point.x}
                </text>
              ) : null
            )
          : null}

        {coordinates.map((point, index) => (
          <rect
            key={`hit-${point.x}`}
            data-chart-hit={point.x}
            fill="transparent"
            height={Math.max(plotHeight, 1)}
            width={Math.max(slotWidth, 1)}
            x={margin.left + slotWidth * index}
            y={margin.top}
            onFocus={() => setActiveIndex(index)}
            onMouseEnter={() => setActiveIndex(index)}
            onMouseMove={() => setActiveIndex(index)}
            onPointerEnter={() => setActiveIndex(index)}
            onPointerMove={() => setActiveIndex(index)}
          />
        ))}
      </svg>

      {active ? (
        <div
          className="analysis-light-chart-tooltip"
          role="tooltip"
          style={{ left: `${(active.cx / width) * 100}%` }}
        >
          <div className="analysis-light-chart-tooltip-label">{active.x}</div>
          <div className="analysis-light-chart-tooltip-value">{valueFormatter(active.value)}</div>
        </div>
      ) : null}
    </div>
  );
}

const DONUT_COLORS = [
  'var(--keeco-color-primary)',
  'var(--keeco-color-runtime)',
  'var(--keeco-color-success)',
  'var(--keeco-color-warning)',
  'var(--keeco-color-model)',
  'var(--keeco-color-error)',
  'var(--keeco-color-info)',
  'var(--keeco-color-danger)'
];

export function LightweightDonutChart({
  ariaLabel,
  data,
  valueFormatter = defaultValueFormatter
}: {
  ariaLabel: string;
  data: LightweightChartPoint[];
  valueFormatter?: (value: number) => string;
}) {
  const items = data.filter((item) => finiteNumber(item.y) > 0);
  const total = items.reduce((sum, item) => sum + finiteNumber(item.y), 0);
  const radius = 72;
  const circumference = 2 * Math.PI * radius;
  let consumed = 0;

  return (
    <div aria-label={ariaLabel} className="analysis-light-donut" role="img">
      <svg aria-hidden className="analysis-light-donut-plot" viewBox="0 0 220 220">
        <circle
          cx="110"
          cy="110"
          fill="none"
          r={radius}
          stroke="var(--keeco-color-bg-fill)"
          strokeWidth="34"
        />
        {items.map((item, index) => {
          const value = finiteNumber(item.y);
          const length = total > 0 ? (value / total) * circumference : 0;
          const offset = -consumed;
          consumed += length;
          return (
            <circle
              key={item.x}
              data-chart-segment={item.x}
              cx="110"
              cy="110"
              fill="none"
              r={radius}
              stroke={DONUT_COLORS[index % DONUT_COLORS.length]}
              strokeDasharray={`${length} ${Math.max(0, circumference - length)}`}
              strokeDashoffset={offset}
              strokeWidth="34"
              transform="rotate(-90 110 110)"
            >
              <title>{`${item.x}: ${valueFormatter(value)}`}</title>
            </circle>
          );
        })}
        <text className="analysis-light-donut-total-label" textAnchor="middle" x="110" y="104">
          合计
        </text>
        <text className="analysis-light-donut-total" textAnchor="middle" x="110" y="128">
          {valueFormatter(total)}
        </text>
      </svg>
      <ul className="analysis-light-donut-legend">
        {items.map((item, index) => (
          <li key={item.x}>
            <i style={{ background: DONUT_COLORS[index % DONUT_COLORS.length] }} />
            <span title={item.x}>{item.x}</span>
            <strong>{valueFormatter(finiteNumber(item.y))}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function valueY(value: number, min: number, max: number, top: number, height: number) {
  if (max <= min) return top + height;
  const ratio = Math.min(1, Math.max(0, (value - min) / (max - min)));
  return top + height * (1 - ratio);
}

function finiteNumber(value: number) {
  return Number.isFinite(value) ? value : 0;
}

function compactAxisValue(value: number) {
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (absolute >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return Math.round(value).toLocaleString(interfaceLocale());
}

function defaultValueFormatter(value: number) {
  return value.toLocaleString(interfaceLocale());
}
