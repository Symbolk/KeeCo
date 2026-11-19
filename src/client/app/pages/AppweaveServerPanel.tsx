import { useQuery } from '@tanstack/react-query';
import { Boxes, Server } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api/client';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import './MemoryPluginOverview.css';
import './AppweaveServerPanel.css';

interface AppweaveServerStatus {
  state: 'running' | 'starting' | 'stopped' | 'failed';
  reason?: 'toolchain' | 'port' | 'engine' | 'connection';
  engines: Record<string, string>;
  workspace?: string;
  connection?: { installationId: string; tools: number };
}

const engineLabels: Record<string, string> = {
  'tracer-webapp': '行为采集',
  'context-model': '语境模型',
  'tracer-db': '数据库探针',
  'build-orchestrator': '织语工作台'
};

const states = {
  install: [
    '安装织语 AppWeave MCP',
    '首次安装会获取并构建引擎栈（需要几分钟），然后自动启动四个引擎服务并接入 MCP 工具。'
  ],
  starting: ['引擎栈启动中', '引擎服务正在启动，请稍候。'],
  connecting: ['MCP 连接建立中', '引擎服务在线，正在接入 MCP 工具目录。'],
  running: ['织语引擎栈运行中', '四个引擎服务在线，MCP 工具已接入会话。'],
  partial: ['部分引擎服务在线', '未在线的引擎对应的工具会报告服务离线。'],
  port: [
    '引擎端口被占用',
    '固定端口上有其他程序。释放端口或在配置中更换 appweaveMcp.ports 后重试。'
  ],
  toolchain: ['引擎栈获取失败', '获取或构建固定版本的引擎栈失败，请检查网络与凭据后重试。'],
  engine: ['引擎启动失败', '请查看宿主日志（AppWeave engine supervisor）后重试。'],
  stopped: ['引擎栈未启动', '安装完成后引擎会随宿主启动；也可以现在手动启动。'],
  loading: ['正在检查引擎栈状态', ''],
  unknown: ['无法读取引擎栈状态', '']
} as const;

export function AppweaveServerPanel({
  installed,
  busy,
  start
}: {
  installed: boolean;
  busy: boolean;
  start(): void;
}) {
  const { user } = useAuth();
  const owner = authSubjectId(user);
  const server = useQuery({
    queryKey: ['appweave-mcp-server', user?.tenantId, owner, installed],
    queryFn: ({ signal }) =>
      apiGet<AppweaveServerStatus>('/api/v1/standard-plugins/builtins/appweave-mcp/server', {
        signal
      }),
    enabled: !!owner,
    retry: false,
    refetchInterval: (query) => (query.state.data?.state === 'starting' ? 3000 : false)
  });
  let state: keyof typeof states = 'stopped';
  if (!installed) state = 'install';
  else if (server.isPending) state = 'loading';
  else if (server.isError || !server.data) state = 'unknown';
  else if (server.data.state === 'running') state = 'running';
  else if (server.data.state === 'starting')
    state = server.data.reason === 'connection' ? 'connecting' : 'starting';
  else if (server.data.state === 'failed')
    state =
      server.data.reason === 'port'
        ? 'port'
        : server.data.reason === 'toolchain'
          ? 'toolchain'
          : 'engine';
  const engines = server.data?.engines ?? {};
  const online = Object.values(engines).filter((value) => value === 'healthy').length;
  const total = Object.keys(engineLabels).length;
  if (state === 'running' && online < total) state = 'partial';
  const [title, detail] = states[state] ?? states.unknown;
  return (
    <section className="memory-plugin-overview memory-core" aria-label={copy('织语引擎栈')}>
      <div className="memory-plugin-connection">
        <div className="memory-plugin-lead">
          <span className="memory-plugin-mark">
            <Server size={24} aria-hidden />
          </span>
          <div aria-live="polite">
            <h2>{copy(title)}</h2>
            {detail && <p>{copy(detail)}</p>}
          </div>
          {state === 'running' ? (
            <Button type="text" onClick={() => void server.refetch()}>
              {copy('刷新状态')}
            </Button>
          ) : state === 'unknown' ? (
            <Button onClick={() => void server.refetch()}>{copy('重试')}</Button>
          ) : state !== 'loading' ? (
            <Button type="primary" disabled={busy} onClick={start}>
              {copy(
                state === 'install'
                  ? '安装并启动服务'
                  : state === 'starting'
                    ? '重新检查'
                    : '重试启动'
              )}
            </Button>
          ) : null}
        </div>
        {Object.keys(engines).length > 0 && (
          <div className="memory-plugin-registry-list">
            <h2>
              <Boxes size={16} aria-hidden /> {copy('引擎服务')}（{online}/{total}）
            </h2>
            <ul>
              {Object.entries(engineLabels).map(([id, label]) => (
                <li key={id}>
                  <span
                    className={
                      'memory-plugin-engine-dot ' + (engines[id] === 'healthy' ? 'ok' : 'down')
                    }
                    aria-hidden
                  />
                  {copy(label)}
                  <code>{engines[id]}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        {server.data?.workspace && (
          <div className="memory-core-address">
            <span>{copy('工作区')}</span>
            <code>{server.data.workspace}</code>
            {server.data.connection && (
              <span>
                {copy('MCP 工具')}
                {server.data.connection.tools}
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
