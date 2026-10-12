/**
 * 服务监控图表 —— 按服务类型渲染核心图（小白友好，点击放大）。
 * node: CPU/内存/磁盘 | redis: 命中率/内存/连接 | postgres: 连接/事务/缓存命中 | go: Goroutine/堆内存/RSS
 * TODO(metrics-expand): 图表组在此按调研清单扩展（每类型 15 张 = 3 列 x 5 行，全部 PromQL 实测）。
 */
import { Empty, Modal, Skeleton, Tooltip } from '@keeco/components/basic';
import { Maximize2 } from 'lucide-react';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { init, use, type EChartsCoreOption, type EChartsType } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useResponsiveModalWidth } from '@keeco/components/basic';
import { MONITOR_RANGES, usePromRange, type PromRangePoint } from '../instances/usePromRange';
import type { MonitorTimeRange } from './TimeRangeBar';

use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

export interface ServiceChartDef {
  key: string;
  title: string;
  color: string;
  unit: '%' | 'MB' | 'count' | 'qps' | 'ms' | 'b/s';
  query: string;
}

export function formatValue(value: number, unit: ServiceChartDef['unit']): string {
  switch (unit) {
    case '%':
      return `${value.toFixed(1)}%`;
    case 'MB':
      return `${(value / 1048576).toFixed(1)} MB`;
    case 'qps':
      return `${value.toFixed(1)} 次/秒`;
    case 'ms':
      return `${value.toFixed(1)} ms`;
    case 'b/s':
      return `${(value / 1024).toFixed(1)} KB/s`;
    default:
      return `${Math.round(value)}`;
  }
}

// 卡片左上角数字：取当前时间窗口均值（切换时间档位时随窗口变化，sync 体验）
// 当前瞬时值见放大 Modal 或曲线末端 tooltip
function windowAvg(points: PromRangePoint[] | null): number | null {
  if (!points || points.length === 0) return null;
  let sum = 0;
  for (const p of points) sum += p.v;
  return sum / points.length;
}

function ChartCanvas({
  chart,
  points,
  height
}: {
  chart: ServiceChartDef;
  points: PromRangePoint[] | null;
  height: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<EChartsType | null>(null);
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
          return `${time} · ${chart.title}：<b>${formatValue(Number(first.value[1]), chart.unit)}</b>`;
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
        ...(chart.unit === '%' ? { max: 100 } : {}),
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

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !option) return;
    let instance = instanceRef.current;
    if (!instance) {
      instance = init(container);
      instanceRef.current = instance;
    }
    instance.setOption(option, true);
    const resize = () => instanceRef.current?.resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [option]);

  useEffect(() => {
    return () => {
      instanceRef.current?.dispose();
      instanceRef.current = null;
    };
  }, []);

  return <div ref={containerRef} style={{ width: '100%', height }} />;
}

function ChartModal({
  open,
  chart,
  range,
  onClose
}: {
  open: boolean;
  chart: ServiceChartDef | null;
  range: MonitorTimeRange;
  onClose: () => void;
}) {
  const modalWidth = useResponsiveModalWidth('60vw');
  const r = MONITOR_RANGES[range.key] ?? MONITOR_RANGES[0];
  const { data, loading, error } = usePromRange(
    open && chart ? chart.query : null,
    r.seconds,
    r.step,
    0,
    range.from,
    range.to
  );

  return (
    <Modal
      open={open && Boolean(chart)}
      title={chart ? chart.title : ''}
      width={modalWidth}
      onCancel={onClose}
      footer={null}
      destroyOnClose
    >
      <div className="instances-monitor-modal-toolbar">
        <span className="services-modal-time">过去 {r.label}</span>
        {range.from !== null ? (
          <span className="services-modal-time services-modal-time-custom">
            {new Date(range.from * 1000).toLocaleString('zh-CN', {
              hour12: false,
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit'
            })}{' '}
            ~{' '}
            {new Date(range.to! * 1000).toLocaleString('zh-CN', {
              hour12: false,
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit'
            })}
          </span>
        ) : null}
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

/** 监控区：9 张核心图（3x3）+ 放大弹窗（时间范围由页面级 TimeRangeBar 统一控制）。 */
export function ServiceCharts({
  serviceType,
  serviceName,
  range
}: {
  serviceType: string;
  serviceName: string;
  range: MonitorTimeRange;
}) {
  const charts = useMemo(
    () => buildServiceCharts(serviceType, serviceName),
    [serviceType, serviceName]
  );
  const r = MONITOR_RANGES[range.key] ?? MONITOR_RANGES[0];
  const [enlarged, setEnlarged] = useState<ServiceChartDef | null>(null);

  // 每类服务固定 15 张图：显式 15 次调用（hooks 规则要求固定顺序，加图需同步扩展）
  // 刷新间隔按窗口自适应：≤1 分钟 15s / ≤5 分钟 30s / 其余 60s（15 秒档位保证近实时）
  const refreshMs = r.seconds <= 60 ? 15_000 : r.seconds <= 300 ? 30_000 : 60_000;
  const state0 = usePromRange(
    charts[0]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state1 = usePromRange(
    charts[1]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state2 = usePromRange(
    charts[2]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state3 = usePromRange(
    charts[3]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state4 = usePromRange(
    charts[4]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state5 = usePromRange(
    charts[5]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state6 = usePromRange(
    charts[6]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state7 = usePromRange(
    charts[7]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state8 = usePromRange(
    charts[8]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state9 = usePromRange(
    charts[9]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state10 = usePromRange(
    charts[10]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state11 = usePromRange(
    charts[11]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state12 = usePromRange(
    charts[12]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state13 = usePromRange(
    charts[13]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const state14 = usePromRange(
    charts[14]?.query ?? null,
    r.seconds,
    r.step,
    refreshMs,
    range.from,
    range.to
  );
  const states = [
    state0,
    state1,
    state2,
    state3,
    state4,
    state5,
    state6,
    state7,
    state8,
    state9,
    state10,
    state11,
    state12,
    state13,
    state14
  ];

  return (
    <div className="instances-monitor">
      <div className="instances-monitor-grid">
        {charts.map((chart, index) => {
          const state = states[index];
          const value = state ? windowAvg(state.data) : null;
          if (!state) {
            return (
              <div className="instances-monitor-card" key={chart.key}>
                <div className="instances-monitor-card-head">
                  <span className="instances-monitor-card-title">{chart.title}</span>
                </div>
                <div className="instances-monitor-value">—</div>
                <div className="instances-monitor-chart">
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="加载中" />
                </div>
              </div>
            );
          }
          return (
            <Tooltip title="点击放大查看" key={chart.key}>
              <div className="instances-monitor-card" onClick={() => setEnlarged(chart)}>
                <div className="instances-monitor-card-head">
                  <span className="instances-monitor-card-title">{chart.title}</span>
                  <Maximize2 size={14} className="instances-monitor-zoom" />
                </div>
                <div className="instances-monitor-value">
                  {value === null ? '—' : formatValue(value, chart.unit)}
                </div>
                <div className="instances-monitor-chart">
                  {state.loading && state.data === null ? (
                    <Skeleton active paragraph={{ rows: 2 }} title={false} />
                  ) : state.error ? (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" />
                  ) : (
                    <ChartCanvas chart={chart} points={state.data} height={96} />
                  )}
                </div>
              </div>
            </Tooltip>
          );
        })}
      </div>
      <ChartModal
        open={Boolean(enlarged)}
        chart={enlarged}
        range={range}
        onClose={() => setEnlarged(null)}
      />
    </div>
  );
}

/** 按类型生成 15 张核心图（3x5）。PromQL 均已在本实例实测（2026-08-19）。 */
export function buildServiceCharts(serviceType: string, serviceName: string): ServiceChartDef[] {
  switch (serviceType) {
    case 'node': {
      return [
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
        },
        {
          key: 'load',
          title: '系统负载（1 分钟）',
          color: '#722ed1',
          unit: 'count',
          query: 'node_load1'
        },
        {
          key: 'net',
          title: '网络吞吐（收+发）',
          color: '#13c2c2',
          unit: 'b/s',
          query:
            'sum(rate(node_network_receive_bytes_total{device!="lo"}[5m])) + sum(rate(node_network_transmit_bytes_total{device!="lo"}[5m]))'
        },
        {
          key: 'diskio',
          title: '磁盘读写吞吐',
          color: '#f5222d',
          unit: 'b/s',
          query:
            'sum(rate(node_disk_read_bytes_total[5m])) + sum(rate(node_disk_written_bytes_total[5m]))'
        },
        {
          key: 'ctx',
          title: '上下文切换',
          color: '#1677ff',
          unit: 'qps',
          query: 'sum(rate(node_context_switches_total[5m]))'
        },
        {
          key: 'intr',
          title: '中断速率',
          color: '#52c41a',
          unit: 'qps',
          query: 'sum(rate(node_intr_total[5m]))'
        },
        {
          key: 'tcp',
          title: 'TCP 连接数',
          color: '#faad14',
          unit: 'count',
          query: 'node_netstat_Tcp_CurrEstab'
        },
        {
          key: 'boot',
          title: '系统启动时长',
          color: '#1677ff',
          unit: 'count',
          query: 'time() - node_boot_time_seconds'
        },
        {
          key: 'fds',
          title: '文件描述符使用率',
          color: '#52c41a',
          unit: '%',
          query: 'node_filefd_allocated / node_filefd_maximum * 100'
        },
        {
          key: 'memactive',
          title: '活跃内存',
          color: '#faad14',
          unit: 'MB',
          query: 'node_memory_Active_bytes'
        },
        {
          key: 'memcache',
          title: '页缓存',
          color: '#722ed1',
          unit: 'MB',
          query: 'node_memory_Cached_bytes'
        },
        {
          key: 'tcpsock',
          title: 'TCP 套接字分配',
          color: '#13c2c2',
          unit: 'count',
          query: 'node_sockstat_TCP_alloc'
        },
        {
          key: 'diskbusy',
          title: '磁盘 IO 繁忙率',
          color: '#f5222d',
          unit: '%',
          query: 'rate(node_disk_io_time_seconds_total[5m]) * 100'
        }
      ];
    }
    case 'redis': {
      return [
        {
          key: 'hit',
          title: '缓存命中率',
          color: '#1677ff',
          unit: '%',
          query:
            '100 * sum(rate(redis_keyspace_hits_total[5m])) / (sum(rate(redis_keyspace_hits_total[5m])) + sum(rate(redis_keyspace_misses_total[5m])))'
        },
        {
          key: 'ops',
          title: '操作速率（OPS）',
          color: '#52c41a',
          unit: 'qps',
          query: 'sum(rate(redis_commands_processed_total[5m]))'
        },
        {
          key: 'mem',
          title: '内存占用',
          color: '#faad14',
          unit: 'MB',
          query: 'redis_memory_used_bytes'
        },
        {
          key: 'clients',
          title: '客户端连接',
          color: '#722ed1',
          unit: 'count',
          query: 'redis_connected_clients'
        },
        {
          key: 'expired',
          title: '过期键速率',
          color: '#13c2c2',
          unit: 'qps',
          query: 'sum(rate(redis_expired_keys_total[5m]))'
        },
        {
          key: 'evicted',
          title: '驱逐键速率',
          color: '#722ed1',
          unit: 'qps',
          query: 'sum(rate(redis_evicted_keys_total[5m]))'
        },
        {
          key: 'frag',
          title: '内存碎片率',
          color: '#f5222d',
          unit: '%',
          query: 'redis_mem_fragmentation_ratio * 100'
        },
        {
          key: 'keys',
          title: '键总数',
          color: '#1677ff',
          unit: 'count',
          query: 'sum(redis_db_keys)'
        },
        {
          key: 'rnet',
          title: '网络吞吐（收+发）',
          color: '#52c41a',
          unit: 'b/s',
          query:
            'sum(rate(redis_net_input_bytes_total[5m])) + sum(rate(redis_net_output_bytes_total[5m]))'
        },
        {
          key: 'peakmem',
          title: '历史峰值内存',
          color: '#1677ff',
          unit: 'MB',
          query: 'redis_memory_used_peak_bytes'
        },
        {
          key: 'uptime',
          title: '运行时长',
          color: '#52c41a',
          unit: 'count',
          query: 'redis_uptime_in_seconds'
        },
        {
          key: 'avgttl',
          title: '键平均 TTL',
          color: '#faad14',
          unit: 'count',
          query: 'redis_db_avg_ttl_seconds'
        },
        {
          key: 'connrate',
          title: '连接建立速率',
          color: '#722ed1',
          unit: 'qps',
          query: 'sum(rate(redis_connections_received_total[5m]))'
        },
        {
          key: 'rssmem',
          title: '内存 RSS',
          color: '#13c2c2',
          unit: 'MB',
          query: 'redis_memory_used_rss_bytes'
        },
        {
          key: 'errors',
          title: '错误累计',
          color: '#f5222d',
          unit: 'count',
          query: 'sum(redis_errors_total)'
        }
      ];
    }
    case 'postgres': {
      return [
        {
          key: 'conns',
          title: '连接数',
          color: '#1677ff',
          unit: 'count',
          query: 'pg_stat_database_numbackends{datname="tongminglaic"}'
        },
        {
          key: 'connratio',
          title: '活跃连接占比',
          color: '#52c41a',
          unit: '%',
          query:
            '100 * sum(pg_stat_activity_count{datname="tongminglaic",state="active"}) by () / max(pg_settings_max_connections) by ()'
        },
        {
          key: 'txn',
          title: '事务速率',
          color: '#faad14',
          unit: 'qps',
          query: 'sum(rate(pg_stat_database_xact_commit{datname="tongminglaic"}[5m]))'
        },
        {
          key: 'cachehit',
          title: '缓存命中率',
          color: '#722ed1',
          unit: '%',
          query:
            '100 * sum(rate(pg_stat_database_blks_hit{datname="tongminglaic"}[5m])) / (sum(rate(pg_stat_database_blks_hit{datname="tongminglaic"}[5m])) + sum(rate(pg_stat_database_blks_read{datname="tongminglaic"}[5m])))'
        },
        {
          key: 'rollback',
          title: '回滚事务',
          color: '#13c2c2',
          unit: 'qps',
          query: 'sum(rate(pg_stat_database_xact_rollback{datname="tongminglaic"}[5m]))'
        },
        {
          key: 'throughput',
          title: '读写吞吐（行/秒）',
          color: '#f5222d',
          unit: 'qps',
          query:
            'sum(rate(pg_stat_database_tup_fetched{datname="tongminglaic"}[5m])) + sum(rate(pg_stat_database_tup_inserted{datname="tongminglaic"}[5m])) + sum(rate(pg_stat_database_tup_updated{datname="tongminglaic"}[5m])) + sum(rate(pg_stat_database_tup_deleted{datname="tongminglaic"}[5m]))'
        },
        {
          key: 'deadlock',
          title: '死锁速率',
          color: '#1677ff',
          unit: 'qps',
          query: 'sum(rate(pg_stat_database_deadlocks{datname="tongminglaic"}[5m]))'
        },
        {
          key: 'conflict',
          title: '冲突速率',
          color: '#52c41a',
          unit: 'qps',
          query: 'sum(rate(pg_stat_database_conflicts{datname="tongminglaic"}[5m]))'
        },
        {
          key: 'tempbytes',
          title: '临时文件写出',
          color: '#faad14',
          unit: 'b/s',
          query: 'sum(rate(pg_stat_database_temp_bytes{datname="tongminglaic"}[5m]))'
        },
        {
          key: 'blksread',
          title: '数据块读速率',
          color: '#1677ff',
          unit: 'qps',
          query: 'sum(rate(pg_stat_database_blks_read{datname="tongminglaic"}[5m]))'
        },
        {
          key: 'tempfiles',
          title: '临时文件创建',
          color: '#52c41a',
          unit: 'qps',
          query: 'sum(rate(pg_stat_database_temp_files{datname="tongminglaic"}[5m]))'
        },
        {
          key: 'seqscan',
          title: '顺序扫描速率',
          color: '#faad14',
          unit: 'qps',
          query: 'sum(rate(pg_stat_user_tables_seq_scan[5m]))'
        },
        {
          key: 'idxscan',
          title: '索引扫描速率',
          color: '#722ed1',
          unit: 'qps',
          query: 'sum(rate(pg_stat_user_tables_idx_scan[5m]))'
        },
        {
          key: 'dbsize',
          title: '数据库大小',
          color: '#13c2c2',
          unit: 'MB',
          query: 'sum(pg_database_size_bytes{datname="tongminglaic"})'
        },
        {
          key: 'locks',
          title: '当前锁数量',
          color: '#f5222d',
          unit: 'count',
          query: 'sum(pg_locks_count)'
        }
      ];
    }
    default: {
      const selector = goSelector(serviceName);
      return [
        {
          key: 'goroutines',
          title: 'Goroutines',
          color: '#1677ff',
          unit: 'count',
          query: `go_goroutines${selector}`
        },
        {
          key: 'heap',
          title: '堆内存',
          color: '#52c41a',
          unit: 'MB',
          query: `go_memstats_heap_inuse_bytes${selector}`
        },
        {
          key: 'rss',
          title: '进程内存 RSS',
          color: '#faad14',
          unit: 'MB',
          query: `process_resident_memory_bytes${selector}`
        },
        {
          key: 'stack',
          title: '栈内存',
          color: '#722ed1',
          unit: 'MB',
          query: `go_memstats_stack_inuse_bytes${selector}`
        },
        {
          key: 'gc-freq',
          title: 'GC 触发频率',
          color: '#13c2c2',
          unit: 'count',
          query: `sum(rate(go_gc_duration_seconds_count${selector}[5m]))`
        },
        {
          key: 'cpu',
          title: '进程 CPU 使用率',
          color: '#f5222d',
          unit: '%',
          query: `rate(process_cpu_seconds_total${selector}[5m]) * 100`
        },
        {
          key: 'threads',
          title: '线程数',
          color: '#1677ff',
          unit: 'count',
          query: `go_threads${selector}`
        },
        {
          key: 'fds',
          title: '打开文件描述符',
          color: '#52c41a',
          unit: 'count',
          query: `process_open_fds${selector}`
        },
        {
          key: 'vmem',
          title: '虚拟内存',
          color: '#faad14',
          unit: 'MB',
          query: `process_virtual_memory_bytes${selector}`
        },
        {
          key: 'heapobj',
          title: '堆对象数',
          color: '#1677ff',
          unit: 'count',
          query: `go_memstats_heap_objects${selector}`
        },
        {
          key: 'runtimesys',
          title: '运行时保留内存',
          color: '#52c41a',
          unit: 'MB',
          query: `go_memstats_sys_bytes${selector}`
        },
        {
          key: 'nextgc',
          title: '下次 GC 阈值',
          color: '#faad14',
          unit: 'MB',
          query: `go_memstats_next_gc_bytes${selector}`
        },
        {
          key: 'allocrate',
          title: '内存分配速率',
          color: '#722ed1',
          unit: 'b/s',
          query: `sum(rate(go_memstats_alloc_bytes_total${selector}[5m]))`
        },
        {
          key: 'procuptime',
          title: '进程运行时长',
          color: '#13c2c2',
          unit: 'count',
          query: `time() - process_start_time_seconds${selector}`
        },
        {
          key: 'lastgc',
          title: '距上次 GC 秒数',
          color: '#f5222d',
          unit: 'count',
          query: `time() - go_memstats_last_gc_time_seconds${selector}`
        }
      ];
    }
  }
}

export function goSelector(serviceName: string): string {
  switch (serviceName) {
    case 'gateway-a':
      return '{job="tongminglaic-gateway",instance="gateway-a"}';
    case 'gateway-b':
      return '{job="tongminglaic-gateway",instance="gateway-b"}';
    case 'api':
      return '{job="tongminglaic-api"}';
    default:
      return `{job=~"tongminglaic-${serviceName}.*"}`;
  }
}

/** 服务健康 up 查询。 */
export function serviceUpQuery(serviceName: string): string {
  switch (serviceName) {
    case 'gateway-a':
      return 'up{job="tongminglaic-gateway",instance="gateway-a"}';
    case 'gateway-b':
      return 'up{job="tongminglaic-gateway",instance="gateway-b"}';
    case 'api':
      return 'up{job="tongminglaic-api"}';
    case 'redis':
      return 'up{job="redis"}';
    case 'postgres':
      return 'up{job="postgres"}';
    case 'node':
      return 'up{job="node-exporter"}';
    default:
      return `up{job=~"tongminglaic-${serviceName}.*"}`;
  }
}
