import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ContentState } from '@keeco/components/basic/ContentState';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { readHostBridge } from '../../shared/host/hostBridge';
import './LocalPerformanceSettings.css';

interface Measurements {
  scope: 'local-backend';
  cpuPercent: number | null;
  memoryBytes: number;
  sampledAt: string;
  storage?: { bytes: number | null; measuredAt: string; incomplete: boolean };
  disk: { freeBytes: number; totalBytes: number; warned: boolean } | null;
}
function bytes(value: number | null | undefined) {
  if (value === null || value === undefined) return interfaceCopy('暂不可用');
  const unit = value >= 1024 ** 3 ? 'GB' : 'MB';
  return `${(value / (unit === 'GB' ? 1024 ** 3 : 1024 ** 2)).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`;
}
export function LocalPerformanceSettings() {
  useInterfaceLanguage();
  const { user } = useAuth();
  const bridge = readHostBridge();
  const client = useQueryClient();
  const caches = useQuery({
    queryKey: ['desktop-cache-storage'],
    queryFn: () => bridge!.getCacheStorage!(),
    enabled: Boolean(bridge?.getCacheStorage),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false
  });
  const clearCaches = useMutation({
    mutationFn: () => bridge!.clearCaches!(),
    onSuccess: (result) => client.setQueryData(['desktop-cache-storage'], result),
    onError: () => {
      void caches.refetch();
    }
  });
  const desktop = useQuery({
    queryKey: ['desktop-performance'],
    queryFn: () => bridge!.getPerformance!(),
    enabled: Boolean(bridge?.getPerformance),
    retry: false,
    staleTime: 5000,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false
  });
  const query = useQuery({
    queryKey: ['local-performance', authSubjectId(user)],
    queryFn: ({ signal }) => apiGet<Measurements>('/api/v1/system/local-performance', { signal }),
    retry: false,
    staleTime: 5000,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false
  });
  const data = query.data;
  return (
    <div className="local-performance">
      {desktop.isError && (
        <Alert
          type="info"
          title={interfaceCopy('桌面进程用量暂不可用')}
          action={
            <Button type="text" onClick={() => void desktop.refetch()}>
              {interfaceCopy('重新读取')}
            </Button>
          }
        />
      )}
      {desktop.data && (
        <>
          <div className="local-performance-heading">
            <strong>{interfaceCopy('桌面界面')}</strong>
            <span>
              {desktop.data.processCount} {interfaceCopy(' 个进程')}
            </span>
          </div>
          <dl className="local-performance-metrics">
            <div>
              <dt>CPU</dt>
              <dd>{desktop.data.cpuPercent.toFixed(1)}%</dd>
            </div>
            <div>
              <dt>{interfaceCopy('内存')}</dt>
              <dd>{bytes(desktop.data.memoryBytes)}</dd>
            </div>
          </dl>
          <p>{interfaceCopy('包含窗口、渲染和图形进程，内存可能包含进程间共享页。')}</p>
        </>
      )}
      {query.isPending && <ContentState busy title={interfaceCopy('正在读取本机用量…')} />}
      {query.isError && (
        <ContentState
          title={interfaceCopy('本机用量暂不可用')}
          description={interfaceCopy('请在运行本地服务的 KeeCo 应用中查看。')}
          actions={
            <Button type="text" onClick={() => void query.refetch()}>
              {interfaceCopy('重新读取')}
            </Button>
          }
        />
      )}
      {data && (
        <>
          <div className="local-performance-heading">
            <strong>{interfaceCopy('本地服务')}</strong>
            <span>{interfaceCopy('每 10 秒更新')}</span>
          </div>
          <dl className="local-performance-metrics">
            <div>
              <dt>CPU</dt>
              <dd>
                {data.cpuPercent === null
                  ? interfaceCopy('采样中…')
                  : `${data.cpuPercent.toFixed(1)}%`}
              </dd>
            </div>
            <div>
              <dt>{interfaceCopy('内存')}</dt>
              <dd>{bytes(data.memoryBytes)}</dd>
            </div>
          </dl>
          <p>{interfaceCopy('统计本地后端进程；CPU 单核满载为 100%。')}</p>
          <div className="local-performance-heading">
            <strong>{interfaceCopy('存储空间')}</strong>
            {readHostBridge()?.revealDataRoot && (
              <Button type="text" onClick={() => void readHostBridge()?.revealDataRoot?.()}>
                {interfaceCopy('打开数据目录')}
              </Button>
            )}
          </div>
          <dl className="local-performance-metrics">
            <div>
              <dt>{interfaceCopy('KeeCo 数据')}</dt>
              <dd>{bytes(data.storage?.bytes)}</dd>
            </div>
            <div>
              <dt>{interfaceCopy('磁盘可用')}</dt>
              <dd>{bytes(data.disk?.freeBytes)}</dd>
            </div>
          </dl>
          {data.disk && (
            <meter
              aria-label={interfaceCopy('磁盘已用空间')}
              min={0}
              max={data.disk.totalBytes}
              value={data.disk.totalBytes - data.disk.freeBytes}
            />
          )}
          <p>{interfaceCopy('数据包含会话、附件、缓存、日志和本机备份，每分钟采样一次。')}</p>
        </>
      )}
      {bridge?.getCacheStorage && (
        <>
          <div className="local-performance-heading">
            <strong>{interfaceCopy('可清理缓存')}</strong>
            {bridge.clearCaches && (
              <Button
                type="text"
                loading={clearCaches.isPending}
                onClick={() => clearCaches.mutate()}
              >
                {interfaceCopy('清理缓存')}
              </Button>
            )}
          </div>
          <dl className="local-performance-metrics">
            <div>
              <dt>{interfaceCopy('网页缓存')}</dt>
              <dd>{bytes(caches.data?.httpBytes)}</dd>
            </div>
            <div>
              <dt>{interfaceCopy('代码缓存')}</dt>
              <dd>{bytes(caches.data?.codeBytes)}</dd>
            </div>
          </dl>
          <p>{interfaceCopy('清理后首次打开内容可能稍慢；账号、草稿、会话和附件保留。')}</p>
          {caches.isError && (
            <StatusNotice as="p" tone="error" role="status">
              {interfaceCopy('缓存用量读取失败。')}{' '}
              <Button type="text" onClick={() => void caches.refetch()}>
                {interfaceCopy('重新读取')}
              </Button>
            </StatusNotice>
          )}
          {clearCaches.isError && (
            <StatusNotice as="p" tone="error" role="alert">
              {interfaceCopy('缓存未完全清理，请重试。')}
            </StatusNotice>
          )}
          {clearCaches.isSuccess && (
            <StatusNotice as="p" tone="info" role="status">
              {interfaceCopy('缓存已清理。')}
            </StatusNotice>
          )}
        </>
      )}
      {data?.storage?.incomplete && (
        <StatusNotice as="p" tone="warning" role="status">
          {interfaceCopy('数据目录较大或暂时无法完整读取，未显示估算值。')}
        </StatusNotice>
      )}
      {data?.disk?.warned && (
        <Alert
          type="warning"
          title={interfaceCopy('磁盘空间不足')}
          description={interfaceCopy('请释放磁盘空间，避免影响文件保存和本地备份。')}
        />
      )}
      {data && (
        <small>
          {interfaceCopy('最近更新 ')}
          {new Date(data.sampledAt).toLocaleTimeString(interfaceLocale())}
        </small>
      )}
    </div>
  );
}
