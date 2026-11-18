import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, Server } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api/client';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import {
  linKeeMemWorkspaceHref,
  memoryManagement,
  type MemoryServerStatus
} from '@keeco/plugins/builtin/memory/public';
import './MemoryPluginOverview.css';

const states = {
  connected: ['已连接本机 LinKeeMem', '此插件以客户端模式使用本机已有的记忆服务。'],
  client: ['使用本机已有的 LinKeeMem', '核对服务地址后连接。需要令牌时，请在连接设置中授权。'],
  offline: ['无法连接已选的记忆服务', '请检查服务是否正在运行，或在连接设置中更新授权。'],
  discovery: ['无法检测本机记忆服务', '请确认宿主能够读取本机监听端口，然后重试。'],
  embedded: ['内置记忆引擎已就绪', '当前部署为 KeeCo 会话提供记忆服务。'],
  running: [
    '记忆服务已启动',
    'KeeCo 会话可使用内置记忆引擎。为其他客户端授权后，它们也可以读写指定范围的记忆。'
  ],
  install: ['安装内置记忆引擎', 'KeeCo 会先查找本机已有的 LinKeeMem 服务，找不到时启动内置服务。'],
  stopped: ['记忆服务尚未启动', '启动服务后，可以为外部客户端分配记忆访问权限。'],
  engine: ['记忆引擎启动失败', '请检查宿主运行状态，然后重试启动。'],
  listener: ['对外服务启动失败', '请检查本机监听端口是否被占用，然后重试启动。'],
  unavailable: ['记忆服务端不可用', '当前宿主尚未配置对外提供记忆服务的运行环境。'],
  loading: ['正在检查记忆服务', ''],
  unknown: ['无法读取记忆服务状态', '']
} as const;

export function MemoryCoreServer({
  installed,
  busy,
  start
}: {
  installed: boolean;
  busy: boolean;
  start(endpoint?: string): void;
}) {
  const { user } = useAuth();
  const owner = authSubjectId(user);
  const server = useQuery({
    queryKey: ['linkeemem-server', user?.tenantId, owner, installed],
    queryFn: ({ signal }) =>
      apiGet<MemoryServerStatus>('/api/v1/standard-plugins/builtins/memory/server', {
        signal,
        ...(!installed ? { query: { prepare: '1' } } : {})
      }),
    enabled: !!owner,
    retry: false
  });
  let state: keyof typeof states = 'install';
  if (!installed && server.data?.state === 'client') state = 'client';
  if (installed) {
    if (server.isPending) state = 'loading';
    else if (server.isError || !server.data) state = 'unknown';
    else if (server.data.state === 'failed')
      state =
        server.data.reason === 'discovery'
          ? 'discovery'
          : server.data.reason === 'listener'
            ? 'listener'
            : 'engine';
    else if (server.data.state === 'client' && server.data.reason === 'connection')
      state = 'offline';
    else state = server.data.state;
  }
  const clientMode = state === 'client' || state === 'connected' || state === 'offline';
  const [title, detail] = states[state] ?? states.unknown;
  const manageSharing = state === 'running' && user?.kind === 'local-owner';
  return (
    <section className="memory-plugin-overview memory-core" aria-label={copy('内置记忆引擎')}>
      <div className="memory-plugin-connection">
        <div className="memory-plugin-lead">
          <span className="memory-plugin-mark">
            <Server size={24} aria-hidden />
          </span>
          <div aria-live="polite">
            <h2>{copy(title)}</h2>
            {detail && <p>{copy(detail)}</p>}
          </div>
          {state === 'running' || state === 'embedded' || state === 'connected' ? (
            <Link
              className="memory-plugin-primary"
              to={
                state === 'connected'
                  ? linKeeMemWorkspaceHref(server.data?.installationId)
                  : memoryManagement.href
              }
            >
              {copy('打开记忆')}
              <ArrowRight size={15} aria-hidden />
            </Link>
          ) : state === 'client' && installed && server.data?.requiresAuthorization ? (
            <Link
              className="memory-plugin-primary"
              to="/market/mcp?q=linkeemem&manage=keeco.memory"
            >
              {copy('配置访问令牌')}
            </Link>
          ) : state === 'unknown' ? (
            <Button onClick={() => void server.refetch()}>{copy('重试')}</Button>
          ) : state !== 'loading' && state !== 'unavailable' ? (
            <Button
              type="primary"
              disabled={busy}
              onClick={() => start(clientMode ? server.data?.endpoint : undefined)}
            >
              {copy(
                state === 'offline'
                  ? '重新连接'
                  : state === 'client'
                    ? installed
                      ? '连接此服务'
                      : '安装并连接'
                    : state === 'install'
                      ? '安装并启动服务'
                      : '重试启动'
              )}
            </Button>
          ) : null}
        </div>
        {((state === 'running' && server.data?.origin) ||
          (clientMode && server.data?.endpoint)) && (
          <div className="memory-core-address">
            <span>{copy(clientMode ? '连接地址' : '服务监听地址')}</span>
            <code>{clientMode ? server.data?.endpoint : server.data?.origin}</code>
            {state === 'running' && (
              <Button type="text" disabled={busy} onClick={() => start()}>
                {copy('检测本机服务')}
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="memory-core-registry">
        <h2>{copy('MCP 服务')}</h2>
        <Link
          to={
            manageSharing || clientMode
              ? '/market/mcp?q=linkeemem&manage=keeco.memory'
              : '/market/mcp?q=linkeemem'
          }
        >
          {copy(
            clientMode ? '连接设置' : manageSharing ? '在 MCP 注册中心管理共享' : 'MCP 注册中心'
          )}
          <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
    </section>
  );
}
