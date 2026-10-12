/**
 * 实例监控 —— 精选 3 张核心图（CPU / 内存 / 磁盘），整机维度。
 * 面向小白用户：图少、当前值大数字、点击可放大查看。
 * 样式对齐 AntD 色板，ECharts 按需注册（同 GatewayRequestTracesPage 模式）。
 */
import { Empty, Modal, Segmented, Skeleton, Tooltip } from '@keeco/components/basic';
import { Maximize2 } from 'lucide-react';
import { LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { init, use, type EChartsCoreOption, type EChartsType } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useResponsiveModalWidth } from '@keeco/components/basic';
import { MONITOR_RANGES, usePromRange, type PromRangePoint } from './usePromRange';

use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

interface MonitorChartDef {
  key: string;
  title: string;
  color: string;
  query: string;
  unit: string;
}

const MONITOR_CHARTS: MonitorChartDef[] = [
  {
    key: 'cpu',
    title: 'CPU 使用率',
    color: '#1677ff',
    unit: '%',
    query: '100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])))'
  },
  {
    key: 'mem',
    title: '内存使用率',
    color: '#52c41a',
    unit: '%',
    query: '100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)'
  },
  {
    key: 'disk',
    title: '磁盘使用率',
    color: '#faad14',
    unit: '%',
    query:
      '100 * (1 - node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"})'
  }
];

function currentValue(points: PromRangePoint[] | null): number | null {
  if (!points || points.length === 0) return null;
  return points[points.length - 1].v;
}

function formatPercent(value: number | null): string {
  if (value === null) return '—';
  return `${value.toFixed(1)}%`;
}

/** ECharts 实例渲染小图；数据为空时显示占位。 */
function MiniChart({
  chart,
  points,
  height = 96
}: {
  chart: MonitorChartDef;
  points: PromRangePoint[] | null;
  height?: number;
}) {
  return <ChartCanvas chart={chart} points={points} height={height} />;
}

function ChartCanvas({
  chart,
  points,
  height,
  onReady
}: {
  chart: MonitorChartDef;
  points: PromRangePoint[] | null;
  height: number;
  onReady?: (instance: EChartsType) => void;
}) {
  const option = useMemo<EChartsCoreOption | null>(() => {
    if (!points || points.length === 0) return null;
    return {
      animation: false,
      grid: { left: 8, right: 8, top: 10, bottom: 6, containLabel: false },
      tooltip: {
        trigger: 'axis',
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { axisValue: number; value: [number, number] } | undefined;
          if (!first) return '';
          const date = new Date(first.axisValue * 1000);
          const pad = (n: number) => String(n).padStart(2, '0');
          const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
          return `${time} · ${chart.title}：<b>${Number(first.value[1]).toFixed(1)}${chart.unit}</b>`;
        }
      },
      xAxis: {
        type: 'time',
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { show: false },
        splitLine: { show: false }
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        axisLabel: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: '#f0f0f0', width: 1 } }
      },
      series: [
        {
          type: 'line',
          data: points.map((p) => [p.t * 1000, p.v]),
          showSymbol: false,
          lineStyle: { color: chart.color, width: 2 },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `${chart.color}33` },
                { offset: 1, color: `${chart.color}08` }
              ]
            }
          },
          smooth: true
        }
      ]
    };
  }, [points, chart]);

  return <EChartsCanvas option={option} height={height} onReady={onReady} />;
}

function EChartsCanvas({
  option,
  height,
  onReady
}: {
  option: EChartsCoreOption | null;
  height: number;
  onReady?: (instance: EChartsType) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<EChartsType | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !option) return;
    let instance = instanceRef.current;
    if (!instance) {
      instance = init(container);
      instanceRef.current = instance;
      onReady?.(instance);
    }
    instance.setOption(option, true);
    const resize = () => instance?.resize();
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
    };
  }, [option, onReady]);

  useEffect(() => {
    return () => {
      instanceRef.current?.dispose();
      instanceRef.current = null;
    };
  }, []);

  return <div ref={containerRef} style={{ width: '100%', height }} />;
}

/** 大图弹窗：点击小图放大查看，可切换时间范围。 */
function ChartModal({
  open,
  chart,
  onClose
}: {
  open: boolean;
  chart: MonitorChartDef | null;
  onClose: () => void;
}) {
  const modalWidth = useResponsiveModalWidth('60vw');
  const [rangeKey, setRangeKey] = useState(2); // 默认 5 分钟（MONITOR_RANGES 索引 2）
  const range = MONITOR_RANGES[rangeKey];
  const { data, loading, error } = usePromRange(
    open && chart ? chart.query : null,
    range.seconds,
    range.step,
    0
  );

  return (
    <Modal
      open={open && Boolean(chart)}
      title={chart ? `${chart.title} · 过去 ${range.label}` : ''}
      width={modalWidth}
      onCancel={onClose}
      footer={null}
      destroyOnClose
    >
      <div className="instances-monitor-modal-toolbar">
        <Segmented
          value={rangeKey}
          options={MONITOR_RANGES.map((item, index) => ({
            label: item.label,
            value: index
          }))}
          onChange={(value) => setRangeKey(value as number)}
        />
      </div>
      <div style={{ height: 380, marginTop: 12 }}>
        {loading && data === null ? (
          <Skeleton active paragraph={{ rows: 8 }} />
        ) : error ? (
          <Empty description={`监控数据暂不可用（${error}）`} />
        ) : !data || data.length === 0 ? (
          <Empty description="该时间段暂无监控数据" />
        ) : (
          chart && <ChartCanvas chart={chart} points={data} height={380} />
        )}
      </div>
    </Modal>
  );
}

/** 监控区：3 张小图，点击放大。 */
export function InstanceMonitorCharts() {
  const [rangeKey, setRangeKey] = useState(2); // 默认 5 分钟
  const range = MONITOR_RANGES[rangeKey];
  const cpu = usePromRange(MONITOR_CHARTS[0].query, range.seconds, range.step);
  const mem = usePromRange(MONITOR_CHARTS[1].query, range.seconds, range.step);
  const disk = usePromRange(MONITOR_CHARTS[2].query, range.seconds, range.step);
  const [enlarged, setEnlarged] = useState<MonitorChartDef | null>(null);

  const charts = [cpu, mem, disk];

  return (
    <div className="instances-monitor">
      <div className="instances-monitor-toolbar">
        <Segmented
          value={rangeKey}
          options={MONITOR_RANGES.map((item, index) => ({
            label: item.label,
            value: index
          }))}
          onChange={(value) => setRangeKey(value as number)}
        />
      </div>
      <div className="instances-monitor-grid">
        {MONITOR_CHARTS.map((chart, index) => {
          const state = charts[index];
          const value = currentValue(state.data);
          return (
            <Tooltip title="点击放大查看" key={chart.key}>
              <div className="instances-monitor-card" onClick={() => setEnlarged(chart)}>
                <div className="instances-monitor-card-head">
                  <span className="instances-monitor-card-title">{chart.title}</span>
                  <Maximize2 size={14} className="instances-monitor-zoom" />
                </div>
                <div className="instances-monitor-value">{formatPercent(value)}</div>
                <div className="instances-monitor-chart">
                  {state.loading && state.data === null ? (
                    <Skeleton active paragraph={{ rows: 2 }} title={false} />
                  ) : state.error ? (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" />
                  ) : (
                    <MiniChart chart={chart} points={state.data} />
                  )}
                </div>
              </div>
            </Tooltip>
          );
        })}
      </div>
      <ChartModal open={Boolean(enlarged)} chart={enlarged} onClose={() => setEnlarged(null)} />
    </div>
  );
}
