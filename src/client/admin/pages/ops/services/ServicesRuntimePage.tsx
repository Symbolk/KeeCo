/**
 * 服务监控页 —— 对 deploy/compose 部署的容器做监控（双面板）。
 * 左：服务清单（后端 NODE_SERVICES 环境变量驱动，当前节点部署的服务）
 * 右：上部「服务元数据卡」（随左侧选中的服务动态变化：容器/宿主/进程元数据）
 *     + 时间范围条（自定义起止在左 + 15秒~24小时快捷档在右）+ 选中服务监控图（点击放大）
 *
 * 数据：
 *  - 服务清单 + 元数据：POST /api/{center|tenant}/v1/ops/service-monitor
 *  - 监控指标：直连同源 /prometheus/api/v1/query_range
 */
import { Alert, Card, Descriptions, Skeleton, Tag } from '@keeco/components/basic';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiQuery, type ObservabilityScope } from '@keeco/shared/api';
import { CopyableText } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { ServiceCharts } from './ServiceCharts';
import {
  ServiceListPanel,
  serviceTypeColor,
  TYPE_LABELS,
  type ServiceItem
} from './ServiceListPanel';
import { DEFAULT_MONITOR_RANGE, TimeRangeBar, type MonitorTimeRange } from './TimeRangeBar';
import './ServicesRuntimePage.css';

interface ServiceMonitorResponse {
  generatedAt: string;
  node: { name: string; host?: string };
  services: ServiceItem[];
  monitoring?: { available: boolean; reason?: string };
}

function useServiceMonitor(scope: ObservabilityScope) {
  const [state, setState] = useState<{
    data: ServiceMonitorResponse | null;
    loading: boolean;
    error: string | null;
  }>({ data: null, loading: true, error: null });

  useEffect(() => {
    let cancelled = false;
    const base = scope === 'platform' ? '/api/center/v1/ops' : '/api/v1/ops';
    apiQuery<ServiceMonitorResponse>(`${base}/service-monitor`)
      .then((data) => {
        if (!cancelled) setState({ data, loading: false, error: null });
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setState({
            data: null,
            loading: false,
            error: cause instanceof Error ? cause.message : '加载失败'
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [scope]);

  return state;
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes <= 0) return '-';
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  return `${(bytes / 1048576).toFixed(0)} MB`;
}

function formatDuration(seconds?: number): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) return '-';
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分钟`;
  return `${m} 分钟`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

interface PortItem {
  ip?: string;
  privatePort: number;
  publicPort?: number;
  type: string;
}

function formatPorts(ports?: PortItem[]): string {
  if (!ports || ports.length === 0) return '-';
  return ports
    .map((p) => {
      const target = p.publicPort ? `${p.publicPort}:` : '';
      return `${target}${p.privatePort}/${p.type}`;
    })
    .join('，');
}

/** 服务元数据卡：内容随左侧选中的服务动态变化（container / host / process / unknown）。 */
function ServiceMetaCard({
  service,
  node,
  onSelectService
}: {
  service: ServiceItem;
  node: { name: string; host?: string };
  onSelectService?: (name: string) => void;
}) {
  const meta = service.meta;
  let body: ReactNode;

  if (!meta || meta.kind === 'unknown') {
    body = (
      <Descriptions column={2} size="small">
        <Descriptions.Item label="服务">{service.name}</Descriptions.Item>
        <Descriptions.Item label="类型">
          {TYPE_LABELS[service.type] ?? service.type}
        </Descriptions.Item>
        <Descriptions.Item label="说明" span={2}>
          <span className="services-meta-muted">
            该服务未匹配到容器或进程元数据（宿主进程/未部署容器，或 Docker 不可达）
          </span>
        </Descriptions.Item>
      </Descriptions>
    );
  } else if (meta.kind === 'container') {
    body = (
      <Descriptions column={2} size="small">
        <Descriptions.Item label="容器名">
          {meta.containerName ? <CopyableText value={meta.containerName} fallback="-" /> : '-'}
        </Descriptions.Item>
        <Descriptions.Item label="状态">
          <Tag color={meta.state === 'running' ? 'green' : 'red'}>{meta.status || meta.state}</Tag>
        </Descriptions.Item>
        <Descriptions.Item label="镜像">{meta.image || '-'}</Descriptions.Item>
        <Descriptions.Item label="重启次数">{meta.restartCount}</Descriptions.Item>
        <Descriptions.Item label="创建时间">{formatDateTime(meta.created)}</Descriptions.Item>
        <Descriptions.Item label="端口映射">{formatPorts(meta.ports)}</Descriptions.Item>
      </Descriptions>
    );
  } else if (meta.kind === 'host') {
    body = (
      <Descriptions column={2} size="small">
        <Descriptions.Item label="主机名">{meta.hostname || '-'}</Descriptions.Item>
        <Descriptions.Item label="系统">{meta.os || '-'}</Descriptions.Item>
        <Descriptions.Item label="内核">{meta.kernel || '-'}</Descriptions.Item>
        <Descriptions.Item label="CPU 核数">{meta.cpuCount || '-'}</Descriptions.Item>
        <Descriptions.Item label="内存总量">{formatBytes(meta.memTotal)}</Descriptions.Item>
        <Descriptions.Item label="开机时长">{formatDuration(meta.uptime)}</Descriptions.Item>
        <Descriptions.Item label="本机部署服务" span={2}>
          {meta.deployedServices && meta.deployedServices.length > 0 ? (
            <span className="services-meta-deployed">
              {meta.deployedServices.map((name) => (
                <Tag
                  key={name}
                  className={onSelectService ? 'services-meta-deployed-tag' : undefined}
                  onClick={
                    onSelectService
                      ? (e) => {
                          e.stopPropagation();
                          onSelectService(name);
                        }
                      : undefined
                  }
                >
                  {name}
                </Tag>
              ))}
            </span>
          ) : (
            <span className="services-meta-muted">未获取到（Docker 不可达或无 compose 容器）</span>
          )}
        </Descriptions.Item>
      </Descriptions>
    );
  } else {
    body = (
      <Descriptions column={2} size="small">
        <Descriptions.Item label="PID">{meta.pid}</Descriptions.Item>
        <Descriptions.Item label="运行时长">
          {formatDuration(
            meta.startedAt ? (Date.now() - new Date(meta.startedAt).getTime()) / 1000 : undefined
          )}
        </Descriptions.Item>
        <Descriptions.Item label="内存 RSS">{formatBytes(meta.rss)}</Descriptions.Item>
        <Descriptions.Item label="启动命令" span={2}>
          <span className="services-meta-cmd">{meta.cmdline || '-'}</span>
        </Descriptions.Item>
      </Descriptions>
    );
  }

  return (
    <Card
      size="small"
      className="instances-card services-meta-card"
      title={<span className="services-meta-title">服务元数据 · {service.name}</span>}
      extra={
        <Tag color={serviceTypeColor(service.type)}>
          {TYPE_LABELS[service.type] ?? service.type}
        </Tag>
      }
    >
      {body}
      <div className="services-meta-footer">
        节点：{node.name ?? '—'}
        {node.host ? <span className="services-meta-node-host"> · {node.host}</span> : null}
      </div>
    </Card>
  );
}

export function ServicesRuntimePage({ scope }: { scope: ObservabilityScope }) {
  const { data, loading, error } = useServiceMonitor(scope);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [range, setRange] = useState<MonitorTimeRange>(DEFAULT_MONITOR_RANGE);

  const services = useMemo(() => data?.services ?? [], [data]);
  const selected = useMemo(
    () => services.find((item) => item.name === selectedName) ?? null,
    [services, selectedName]
  );

  // 清单加载完成后默认选中第一个（小白友好：进来即有内容）
  useEffect(() => {
    if (selectedName === null && services.length > 0) {
      setSelectedName(services[0].name);
    }
  }, [services, selectedName]);

  return (
    <ProPageContainer surface="admin" className="ops-services-monitor-page">
      {error ? (
        <Alert
          type="error"
          showIcon
          message="服务清单加载失败"
          description={`${error}（检查后端服务与 NODE_SERVICES 配置）`}
        />
      ) : loading ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : (
        <>
          {data?.monitoring && !data.monitoring.available ? (
            <Alert
              type="warning"
              showIcon
              message="监控服务未安装"
              description={
                data.monitoring.reason ||
                '请联系服务管理员安装监控服务（docker-compose.option.sys-monitor.yml）'
              }
            />
          ) : null}
          <div className="instances-master">
            <ServiceListPanel
              services={services}
              selectedName={selectedName}
              onSelect={(service) => setSelectedName(service.name)}
            />
            <div className="services-right">
              {!selected ? (
                <div className="instances-right instances-right-empty">
                  <Alert
                    type="info"
                    showIcon
                    message="暂无服务"
                    description="在部署环境变量 NODE_SERVICES 中配置需要监控的服务（如 node,gateway-a,gateway-b,api,redis,postgres）"
                  />
                </div>
              ) : (
                <>
                  {/* 上部：服务元数据卡（随选中服务动态变化） */}
                  <ServiceMetaCard
                    service={selected}
                    node={data?.node ?? { name: '' }}
                    onSelectService={(name) => setSelectedName(name)}
                  />

                  {/* 时间范围条：自定义起止（左）+ 固定时间间隔（右） */}
                  <Card size="small" className="instances-card services-range-card">
                    <TimeRangeBar value={range} onChange={setRange} />
                  </Card>

                  {/* 选中服务监控图（每类 9 张，3x3） */}
                  <Card size="small" className="instances-card" title={`${selected.name} · 监控`}>
                    <ServiceCharts
                      serviceType={selected.type}
                      serviceName={selected.name}
                      range={range}
                    />
                  </Card>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </ProPageContainer>
  );
}
