import { ActionSurface } from '@keeco/components/basic';
/**
 * 左面板：部署服务平铺列表（node/redis/postgres/go 服务），带健康状态点。
 * 另导出服务元数据类型（ServiceMeta，后端 /ops/service-monitor 按选中服务动态返回）。
 */
import { Empty, Tag, Tooltip } from '@keeco/components/basic';
import { usePromInstant } from './usePromInstant';
import { serviceUpQuery } from './ServiceCharts';

/** 容器元数据（服务在 Docker 内且按 compose 服务名匹配到） */
export interface ServiceMetaContainer {
  kind: 'container';
  containerName: string;
  image: string;
  state: string;
  status: string;
  created: string;
  restartCount: number;
  ports: Array<{
    ip?: string;
    privatePort: number;
    publicPort?: number;
    type: string;
  }>;
}

/** 宿主元数据（node 服务 → 宿主系统信息） */
export interface ServiceMetaHost {
  kind: 'host';
  hostname: string;
  os: string;
  kernel: string;
  cpuCount: number;
  memTotal: number;
  uptime: number;
  /** 本节点上部署的 compose 服务名（含监控栈等全部容器），后端 docker 标签解析 */
  deployedServices?: string[];
}

/** 进程元数据（api 服务 → API 自身宿主进程） */
export interface ServiceMetaProcess {
  kind: 'process';
  pid: number;
  startedAt: string;
  rss: number;
  cmdline: string;
}

/** 未匹配到容器/进程元数据的兜底 */
export interface ServiceMetaUnknown {
  kind: 'unknown';
}

export type ServiceMeta =
  ServiceMetaContainer | ServiceMetaHost | ServiceMetaProcess | ServiceMetaUnknown;

export interface ServiceItem {
  name: string;
  type: string;
  meta?: ServiceMeta | null;
}

export const TYPE_LABELS: Record<string, string> = {
  node: '节点',
  redis: 'Redis',
  postgres: 'PostgreSQL',
  go: 'Go 服务'
};

export function serviceTypeColor(type: string): string {
  switch (type) {
    case 'node':
      return 'geekblue';
    case 'redis':
      return 'red';
    case 'postgres':
      return 'cyan';
    default:
      return 'purple';
  }
}

function shortName(name: string) {
  return name.length > 18 ? `${name.slice(0, 15)}…` : name;
}

export function ServiceListPanel({
  services,
  selectedName,
  onSelect
}: {
  services: ServiceItem[];
  selectedName: string | null;
  onSelect: (service: ServiceItem) => void;
}) {
  if (services.length === 0) {
    return (
      <div className="instances-left">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无服务清单（检查后端 NODE_SERVICES 配置）"
        />
      </div>
    );
  }

  return (
    <div className="instances-left">
      <div className="instances-left-title">服务清单</div>
      <div className="instances-left-list">
        {services.map((service) => {
          const selected = service.name === selectedName;
          const upQuery = serviceUpQuery(service.name);
          // 服务名已知才查询状态；未知服务类型不查（避免无效请求）
          const up = usePromInstant(upQuery, 10_000);
          const healthy = up.value !== null && up.value > 0;
          return (
            <ActionSurface
              key={service.name}
              className="instances-left-item"
              selected={selected}
              onActivate={() => onSelect(service)}
            >
              <span
                className="instances-left-item-dot"
                style={{
                  background: up.value === null ? '#bfbfbf' : healthy ? '#52c41a' : '#f5222d'
                }}
              />
              <div className="instances-left-item-body">
                <div className="instances-left-item-top">
                  <Tooltip title={service.name}>
                    <span className="instances-left-item-id">{shortName(service.name)}</span>
                  </Tooltip>
                  <Tag color={serviceTypeColor(service.type)}>
                    {TYPE_LABELS[service.type] ?? service.type}
                  </Tag>
                </div>
                <div className="instances-left-item-meta">
                  {up.value === null ? '状态未知' : healthy ? '运行中' : '异常'}
                </div>
              </div>
            </ActionSurface>
          );
        })}
      </div>
    </div>
  );
}
