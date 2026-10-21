import { ContentState } from '@keeco/components/basic/ContentState';
import { useQuery } from '@tanstack/react-query';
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
  if (value === null || value === undefined) return '暂不可用';
  const unit = value >= 1024 ** 3 ? 'GB' : 'MB';
  return `${(value / (unit === 'GB' ? 1024 ** 3 : 1024 ** 2)).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`;
}
export function LocalPerformanceSettings() {
  const { user } = useAuth();
  const bridge = readHostBridge();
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
    queryKey: ['local-performance', user?.accountId],
    queryFn: ({ signal }) => apiGet<Measurements>('/api/v1/system/local-performance', { signal }),
    retry: false,
    staleTime: 5000,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false
  });
  if (query.isPending) return <ContentState layout="fill" busy title="正在读取本机用量…" />;
  if (query.isError)
    return (
      <ContentState
        layout="fill"
        title="本机用量暂不可用"
        description="请在运行本地服务的 KeeCo 应用中查看。"
        actions={
          <Button type="text" onClick={() => void query.refetch()}>
            重新读取
          </Button>
        }
      />
    );
  const data = query.data;
  return (
    <section className="local-performance" aria-label="性能与存储">
      {desktop.isError && (
        <Alert
          type="info"
          title="桌面进程用量暂不可用"
          action={
            <Button type="text" onClick={() => void desktop.refetch()}>
              重新读取
            </Button>
          }
        />
      )}
      {desktop.data && (
        <>
          <div className="local-performance-heading">
            <h3>桌面界面</h3>
            <span>{desktop.data.processCount} 个进程</span>
          </div>
          <dl className="local-performance-metrics">
            <div>
              <dt>CPU</dt>
              <dd>{desktop.data.cpuPercent.toFixed(1)}%</dd>
            </div>
            <div>
              <dt>内存</dt>
              <dd>{bytes(desktop.data.memoryBytes)}</dd>
            </div>
          </dl>
          <p>包含窗口、渲染和图形进程，内存可能包含进程间共享页。</p>
        </>
      )}
      <div className="local-performance-heading">
        <h3>本地服务</h3>
        <span>每 10 秒更新</span>
      </div>
      <dl className="local-performance-metrics">
        <div>
          <dt>CPU</dt>
          <dd>{data.cpuPercent === null ? '采样中…' : `${data.cpuPercent.toFixed(1)}%`}</dd>
        </div>
        <div>
          <dt>内存</dt>
          <dd>{bytes(data.memoryBytes)}</dd>
        </div>
      </dl>
      <p>统计本地后端进程；CPU 单核满载为 100%。</p>
      <div className="local-performance-heading">
        <h3>存储空间</h3>
        {readHostBridge()?.revealDataRoot && (
          <Button type="text" onClick={() => void readHostBridge()?.revealDataRoot?.()}>
            打开数据目录
          </Button>
        )}
      </div>
      <dl className="local-performance-metrics">
        <div>
          <dt>KeeCo 数据</dt>
          <dd>{bytes(data.storage?.bytes)}</dd>
        </div>
        <div>
          <dt>磁盘可用</dt>
          <dd>{bytes(data.disk?.freeBytes)}</dd>
        </div>
      </dl>
      {data.disk && (
        <meter
          aria-label="磁盘已用空间"
          min={0}
          max={data.disk.totalBytes}
          value={data.disk.totalBytes - data.disk.freeBytes}
        />
      )}
      <p>数据包含会话、附件、缓存、日志和本机备份，每分钟采样一次。</p>
      {data.storage?.incomplete && (
        <p role="status">数据目录较大或暂时无法完整读取，未显示估算值。</p>
      )}
      {data.disk?.warned && (
        <Alert
          type="warning"
          title="磁盘空间不足"
          description="请释放磁盘空间，避免影响文件保存和本地备份。"
        />
      )}
      <small>最近更新 {new Date(data.sampledAt).toLocaleTimeString()}</small>
    </section>
  );
}
