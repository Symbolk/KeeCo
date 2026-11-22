import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Activity, CircleAlert } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import type { ApiError } from '@keeco/shared/api';
import { usePlatformServiceMonitor, usePlatformUsage } from '@keeco/shared/hooks';

const refreshInterval = 60_000;

function statusText(
  label: string,
  value: string | undefined,
  loading: boolean,
  error: ApiError | null
) {
  if (error?.status === 401 || error?.status === 403) return `无权查看${label}`;
  if (error) return `${label}暂不可用`;
  if (loading) return `正在读取${label}`;
  return value ?? `暂无${label}数据`;
}

export function PlatformHomeStatus() {
  const usage = usePlatformUsage(
    { days: 1, sections: 'totals' },
    { retry: false, refetchInterval: refreshInterval }
  );
  const runtime = usePlatformServiceMonitor({ refetchInterval: refreshInterval });
  const count = usage.data?.totals?.requestCount;
  const usageText =
    usage.data?.scope === 'platform' && typeof count === 'number'
      ? `近 24 小时平台调用 ${count.toLocaleString()} 次${usage.data.meta?.hasMissingEvents ? '（部分用量待归集）' : ''}`
      : undefined;
  const services = runtime.data?.services;
  const runtimeText = services?.length
    ? `当前节点 ${services.filter((service) => service.status === 'ok').length}/${services.length} 项服务采集正常`
    : undefined;
  const failed = Boolean(usage.error || runtime.error);
  const Icon = failed ? CircleAlert : Activity;

  return (
    <StatusNotice
      as="div"
      tone="error"
      className="platform-home-notice"
      role="status"
      aria-label="平台统计与运行状态"
    >
      <Icon size={18} aria-hidden />
      <span>{statusText('平台统计', usageText, usage.isPending, usage.error)}</span>
      <span>{statusText('节点运行状态', runtimeText, runtime.isPending, runtime.error)}</span>
      {failed && (
        <Button
          type="text"
          loading={Boolean(
            (usage.error && usage.isFetching) || (runtime.error && runtime.isFetching)
          )}
          onClick={() => {
            if (usage.error) void usage.refetch();
            if (runtime.error) void runtime.refetch();
          }}
        >
          重试
        </Button>
      )}
    </StatusNotice>
  );
}
