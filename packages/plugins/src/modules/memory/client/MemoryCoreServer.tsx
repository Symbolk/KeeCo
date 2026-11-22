import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import {
  ConnectAccountRow,
  PluginAccountRow,
  PluginConnectionSection
} from '@keeco/components/advanced/market/PluginAccountRow';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Server } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { scopedMemoryApi } from '@keeco/plugins/memory/client/api/scopedMemory';
import {
  scopedMemorySections,
  pluginMemoryScopeHref,
  pluginMemoryLibraryHref
} from '@keeco/plugins/memory/client/sections';
import { apiGet } from '@keeco/shared/api/client';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import type { MemoryServerStatus } from '@keeco/plugins/memory/public';
import './MemoryPluginOverview.css';
import { pluginMemberHref } from '@keeco/shared/pluginUI/catalogLinks';

const states = {
  connected: ['已连接本机 LinkeeMem', '此插件以客户端模式使用本机已有的记忆服务。'],
  client: ['使用本机已有的 LinkeeMem', '核对服务地址后连接。需要令牌时，请在连接设置中授权。'],
  offline: ['无法连接已选的记忆服务', '请检查服务是否正在运行，或在连接设置中更新授权。'],
  discovery: ['无法检测本机记忆服务', '请确认宿主能够读取本机监听端口，然后重试。'],
  embedded: ['内置记忆引擎已就绪', '当前部署为 KeeCo 会话提供记忆服务。'],
  running: [
    '记忆服务已启动',
    'KeeCo 会话可使用内置记忆引擎。为其他客户端授权后，它们也可以读写指定范围的记忆。'
  ],
  install: ['安装内置记忆引擎', 'KeeCo 会先查找本机已有的 LinkeeMem 服务，找不到时启动内置服务。'],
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
  if (server.isPending) state = 'loading';
  else if (server.isError || !server.data) state = 'unknown';
  else if (server.data.state === 'unavailable') state = 'unavailable';
  else if (!installed && server.data.state === 'client') state = 'client';
  else if (installed || server.data.reason === 'discovery') {
    if (server.data.state === 'failed')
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
  const canInstall = !installed && (state === 'install' || state === 'client');
  const clientMode = state === 'client' || state === 'connected' || state === 'offline';
  const [title, detail] = states[state] ?? states.unknown;
  const manageSharing = state === 'running' && user?.kind === 'local-owner';

  const memberHref =
    clientMode && server.data?.installationId
      ? pluginMemberHref('linkeemem', 'mcp', {
          member: 'mcp:linkeemem',
          installation: server.data.installationId
        })
      : pluginMemberHref('linkeemem', 'sharing');

  return (
    <section className="memory-plugin-overview memory-core" aria-label={copy('内置记忆引擎')}>
      <PluginConnectionSection title={copy('MCP 服务')}>
        {canInstall ? (
          <ConnectAccountRow
            centered
            hint={copy(detail)}
            label={copy(clientMode ? '安装并连接' : '安装并启动服务')}
            disabled={busy}
            onConnect={() => start(clientMode ? server.data?.endpoint : undefined)}
          />
        ) : (
          <PluginAccountRow
            heading
            icon={<Server size={18} />}
            name={copy(title)}
            status={detail && copy(detail)}
          >
            {state === 'running' || state === 'embedded' || state === 'connected' ? (
              <Link
                className="memory-plugin-primary"
                to={
                  state === 'connected'
                    ? pluginMemoryLibraryHref(server.data?.installationId)
                    : pluginMemoryScopeHref()
                }
              >
                {copy('打开记忆')}
                <ArrowRight size={15} aria-hidden />
              </Link>
            ) : state === 'client' && installed && server.data?.requiresAuthorization ? (
              <Link className="memory-plugin-primary" to={memberHref}>
                {copy('配置访问令牌')}
              </Link>
            ) : state === 'unknown' || (!installed && state === 'discovery') ? (
              <Button onClick={() => void server.refetch()}>{copy('重试')}</Button>
            ) : state !== 'loading' && state !== 'unavailable' ? (
              <Button
                type="primary"
                disabled={busy}
                onClick={() => start(clientMode ? server.data?.endpoint : undefined)}
              >
                {copy(
                  state === 'offline' ? '重新连接' : state === 'client' ? '连接此服务' : '重试启动'
                )}
              </Button>
            ) : null}
          </PluginAccountRow>
        )}
        {((state === 'running' && server.data?.origin) ||
          (clientMode && server.data?.endpoint)) && (
          <div className="memory-core-address">
            <span>{copy(clientMode ? '连接地址' : '服务监听地址')}</span>
            <code>{clientMode ? server.data?.endpoint : server.data?.origin}</code>
            {state === 'running' && (
              <MemoryServiceDiscovery
                owner={owner}
                tenant={user?.tenantId}
                busy={busy}
                start={start}
              />
            )}
          </div>
        )}
      </PluginConnectionSection>
      {(state === 'running' || state === 'embedded') && (
        <MemoryScopeLinks owner={owner} tenant={user?.tenantId} />
      )}
      {(manageSharing || (clientMode && installed && server.data?.installationId)) && (
        <div className="memory-core-registry">
          <Link to={memberHref}>
            {copy(clientMode ? '连接设置' : '管理共享')}
            <ArrowRight size={14} aria-hidden />
          </Link>
        </div>
      )}
    </section>
  );
}

function MemoryServiceDiscovery({
  owner,
  tenant,
  busy,
  start
}: {
  owner: string | null | undefined;
  tenant: string | null | undefined;
  busy: boolean;
  start(endpoint: string): void;
}) {
  const { hash } = useLocation();
  const [requested, setRequested] = useState(false);
  const open = requested || hash === '#detect-memory';
  const scan = useQuery({
    queryKey: ['linkeemem-discovery', tenant, owner],
    queryFn: ({ signal }) =>
      apiGet<MemoryServerStatus>('/api/v1/standard-plugins/builtins/memory/server', {
        signal,
        query: { prepare: '1' }
      }),
    enabled: open && !!owner,
    refetchOnWindowFocus: false,
    retry: false
  });
  const target = scan.data?.state === 'client' ? scan.data.endpoint : undefined;
  return (
    <>
      <Button
        type="text"
        disabled={busy || scan.isFetching}
        onClick={() => {
          if (open) void scan.refetch();
          else setRequested(true);
        }}
      >
        {copy('检测本机服务')}
      </Button>
      {open &&
        (scan.isFetching ? (
          <StatusNotice as="span" tone="loading" role="status">
            {copy('正在检测本机服务…')}
          </StatusNotice>
        ) : scan.isError ? (
          <StatusNotice as="span" tone="warning" role="alert">
            {copy('无法检测本机记忆服务')}
          </StatusNotice>
        ) : target ? (
          <>
            <code>{target}</code>
            <Button disabled={busy} onClick={() => start(target)}>
              {copy('连接此服务')}
            </Button>
          </>
        ) : (
          <StatusNotice as="span" tone="info" role="status">
            {copy('未检测到独立 LinkeeMem 服务。请先在本机启动服务，再重新检测。')}
          </StatusNotice>
        ))}
    </>
  );
}

function MemoryScopeLinks({
  owner,
  tenant
}: {
  owner: string | undefined | null;
  tenant: string | undefined | null;
}) {
  const [open, setOpen] = useState(false);
  const scopes = useQuery({
    queryKey: ['memory-scopes', tenant, owner],
    queryFn: ({ signal }) => scopedMemoryApi.scopes({ signal }),
    enabled: open && !!owner,
    retry: false
  });
  const sections = scopedMemorySections.filter(({ value }) =>
    scopes.data?.some((scope) => scope.kind === value)
  );
  return (
    <Disclosure
      className="memory-scope-links"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <Disclosure.Summary>{copy('可访问的记忆范围')}</Disclosure.Summary>
      {open &&
        (scopes.isError ? (
          <StatusNotice as="p" tone="warning" role="alert">
            {copy('无法读取记忆范围。')}{' '}
            <Button onClick={() => void scopes.refetch()}>{copy('重试')}</Button>
          </StatusNotice>
        ) : scopes.isPending ? (
          <StatusNotice as="p" tone="loading" role="status">
            {copy('加载中')}
          </StatusNotice>
        ) : sections.length ? (
          <ul>
            {sections.map(({ value, label }) => (
              <li key={value}>
                <Link to={pluginMemoryScopeHref(value)}>
                  {label}
                  <ArrowRight size={14} aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p>{copy('当前账号没有可访问的记忆范围。')}</p>
        ))}
    </Disclosure>
  );
}
