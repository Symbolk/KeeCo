import { linKeeMemWorkspaceHref } from '@keeco/plugins/builtin/memory/public';
import { McpFrameworkIcon } from './McpFrameworkPicker';
import { McpFrameworkDiscovery, McpRecentCalls } from './McpRegistryActivity';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, ContentState, Disclosure } from '@keeco/components/basic';
import { mcpFrameworkNames } from '@keeco/contracts';
import type {
  DiscoveredMcpService,
  McpRegistryEntry,
  LocalMcpInventory,
  McpOutboundCall
} from '@keeco/contracts';
import { apiGet } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { localText } from './pluginLibraryPresentation';
import {
  McpServiceDrawer,
  ServiceTitle,
  serviceMark,
  serviceIdentifier,
  type ManagedService
} from './McpServiceDrawer';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import { ArrowUpRight } from 'lucide-react';
import './McpRegistry.css';

export function useMcpRegistry(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    enabled,
    queryKey: ['mcp-registry', authSubjectId(user), user?.tenantId],
    queryFn: ({ signal }) =>
      apiGet<{
        entries: McpRegistryEntry[];
        local?: LocalMcpInventory;
        outbound?: McpOutboundCall[];
      }>('/api/v1/standard-plugins/mcp-registry', { signal }),
    refetchInterval: (query) => (query.state.data?.local ? 60_000 : false),
    retry: false
  });
}

export function McpRegistry({
  registry,
  search,
  view,
  canRegister,
  onRegister
}: {
  registry: ReturnType<typeof useMcpRegistry>;
  search: string;
  view: 'registry' | 'discover' | 'calls';
  canRegister: boolean;
  onRegister(service: DiscoveredMcpService): void;
}) {
  const language = useInterfaceLanguage();
  const location = useLocation();
  const { user } = useAuth();
  const ownerKey = JSON.stringify([authSubjectId(user), user?.tenantId]);
  const [params, setParams] = useSearchParams();
  const managedKey = params.get('manage');
  const setManagedKey = (value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set('manage', value);
    else next.delete('manage');
    setParams(next, { replace: true, state: location.state });
  };
  if (registry.isError && !registry.data)
    return (
      <ContentState
        tone="error"
        title={copy('无法读取 MCP 注册中心')}
        actions={<Button onClick={() => void registry.refetch()}>{copy('重试')}</Button>}
      />
    );
  if (!registry.data) return <ContentState busy title={copy('正在读取目录')} />;
  const refreshError = registry.isError && (
    <p role="alert">
      {copy('无法刷新注册中心。')}{' '}
      <Button onClick={() => void registry.refetch()}>{copy('重试')}</Button>
    </p>
  );
  if (view === 'discover') {
    return (
      <>
        {refreshError}
        {registry.data.local && (
          <McpFrameworkDiscovery
            key={ownerKey}
            ownerKey={ownerKey}
            search={search}
            sources={registry.data.local.sources}
          />
        )}
      </>
    );
  }
  if (view === 'calls') {
    const serverNames = new Map<string, string>();
    for (const entry of registry.data.entries) {
      if (entry.kind === 'embedded')
        serverNames.set(entry.serviceKey, localText(entry.name, language));
      if (entry.kind === 'publication')
        serverNames.set(entry.packageKey, localText(entry.name, language));
    }
    return (
      <div className="mcp-registry">
        {refreshError}
        <McpRecentCalls
          search={search}
          local={registry.data.local}
          outbound={registry.data.outbound ?? []}
          serverNames={serverNames}
          refresh={() => void registry.refetch()}
          refreshing={registry.isFetching}
        />
      </div>
    );
  }
  const term = search.trim().toLocaleLowerCase();
  const registeredSources = registry.data.local?.sources ?? [];
  const importedIds = new Set(registeredSources.map((source) => source.installationId));
  const externalConnections = new Map(
    registry.data.entries
      .filter((entry) => entry.kind === 'connection')
      .map((entry) => [entry.installationId, entry])
  );
  const entries = registry.data.entries
    .filter(
      (entry) =>
        entry.kind !== 'connection' ||
        entry.coreMemoryClient ||
        !importedIds.has(entry.installationId)
    )
    .filter((entry) =>
      [
        localText(entry.name, language),
        entry.kind === 'discovered' && entry.url,
        entry.kind === 'connection' && entry.serverOrigin,
        entry.kind === 'connection' && entry.componentId,
        entry.kind === 'embedded' && [entry.serviceKey, ...entry.tools].join(' '),
        'packageKey' in entry && entry.packageKey
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase()
        .includes(term)
    );

  const sources = registeredSources
    .filter(
      (source) =>
        !source.installationId || !externalConnections.get(source.installationId)?.coreMemoryClient
    )
    .filter((source) =>
      [source.name, mcpFrameworkNames[source.framework], source.transport, source.origin]
        .join(' ')
        .toLocaleLowerCase()
        .includes(term)
    );
  const managed = registry.data.entries.find(
    (entry): entry is ManagedService =>
      entry.kind !== 'discovered' &&
      (entry.kind !== 'embedded' || !!registry.data.local) &&
      serviceIdentifier(entry) === managedKey
  );
  return (
    <div className="mcp-registry" aria-label={copy('MCP 注册中心')}>
      {refreshError}
      {registry.data.local?.scanFailed && <p role="alert">{copy('无法枚举本机监听端口。')}</p>}
      {!entries.length && !sources.length && (
        <ContentState title={copy(term ? '没有匹配的结果' : '尚未登记 MCP 服务')} />
      )}
      {(['server', 'server-and-client', 'client'] as const).map((role) => {
        const rows = entries.filter((entry) => entry.role === role);
        if (!rows.length) return null;
        return (
          <section className="mcp-registry-group" key={role} aria-labelledby={'mcp-group-' + role}>
            <header className="mcp-group-heading">
              <h2 id={'mcp-group-' + role}>
                {copy(role === 'client' ? '外部服务' : role === 'server' ? '对外服务' : '内嵌服务')}
              </h2>
            </header>
            <ul className="mcp-service-list">
              {rows.map((entry) => {
                const listenerUrl =
                  entry.kind === 'discovered'
                    ? entry.url
                    : entry.kind === 'connection'
                      ? entry.detectedUrl
                      : undefined;
                const listener = registry.data?.local?.listeners.find((s) => s.url === listenerUrl);
                const key = serviceIdentifier(entry);
                const identifier =
                  entry.kind === 'discovered'
                    ? entry.url
                    : entry.kind === 'embedded' ||
                        (entry.kind === 'connection' && entry.coreMemoryClient)
                      ? key
                      : entry.packageKey;
                const mark = serviceMark(entry);

                const source =
                  entry.kind === 'embedded'
                    ? '宿主内嵌'
                    : entry.kind === 'publication'
                      ? '宿主插件'
                      : entry.kind === 'connection'
                        ? entry.coreMemoryClient
                          ? '本机已有服务'
                          : '已安装组件'
                        : listener
                          ? listener.requiresAuthorization
                            ? '等待连接授权'
                            : '本机 MCP 握手'
                          : '实例配置';
                return (
                  <li className="mcp-service-row" key={key}>
                    <div className="mcp-service-identity">
                      <img src={capabilityMarks[mark] ?? capabilityMarks.mcp} alt="" />
                      <div>
                        <ServiceTitle name={localText(entry.name, language)} role={entry.role} />
                        <code>{identifier}</code>
                      </div>
                    </div>
                    <div className="mcp-service-source">
                      <span>{copy(source)}</span>
                      {listener && (
                        <small>
                          {[
                            listener.version && 'v' + listener.version,
                            listener.process,
                            listener.pid && 'PID ' + listener.pid
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      )}
                      {entry.kind === 'connection' && (
                        <small>
                          {entry.serverOrigin ?? 'stdio'} ·{' '}
                          {copy(entry.connected ? '已连接' : '未连接')}
                        </small>
                      )}
                      {entry.kind === 'embedded' && <small>{entry.tools.join(' · ')}</small>}
                      {entry.kind === 'embedded' && entry.upstream && (
                        <a href={entry.upstream} target="_blank" rel="noreferrer">
                          {copy('上游源码')} {entry.version} <ArrowUpRight size={13} aria-hidden />
                        </a>
                      )}
                      {'packageSource' in entry && entry.packageSource && (
                        <Disclosure className="mcp-package">
                          <Disclosure.Summary>{copy('软件包来源')}</Disclosure.Summary>
                          <dl className="mcp-facts">
                            {entry.packageSource.publisher && (
                              <>
                                <dt>{copy('清单发布者')}</dt>
                                <dd>{entry.packageSource.publisher}</dd>
                              </>
                            )}
                            <dt>{copy('软件包')}</dt>
                            <dd>
                              <code>{entry.packageKey}</code>
                            </dd>
                            {entry.packageSource.version && (
                              <>
                                <dt>{copy('版本')}</dt>
                                <dd>{entry.packageSource.version}</dd>
                              </>
                            )}
                            <dt>{copy('摘要')}</dt>
                            <dd>
                              <code>{entry.packageSource.digest}</code>
                            </dd>
                          </dl>
                        </Disclosure>
                      )}
                    </div>
                    <div className="mcp-service-actions">
                      {entry.kind === 'discovered' && entry.managedByMemory && (
                        <Link to="/market/plugins?plugin=linkeemem">{copy('管理 LinKeeMem')}</Link>
                      )}
                      {entry.kind === 'discovered' && !entry.managedByMemory && canRegister && (
                        <Button onClick={() => onRegister(entry)}>{copy('配置客户端')}</Button>
                      )}
                      {entry.kind === 'connection' && (
                        <Button onClick={() => setManagedKey(key)}>{copy('连接设置')}</Button>
                      )}
                      {entry.kind === 'connection' && entry.memoryLibrary && (
                        <Link
                          to={linKeeMemWorkspaceHref(entry.installationId)}
                          state={{ mcpRegistryReturn: location.pathname + location.search }}
                        >
                          {copy('打开记忆库')}
                        </Link>
                      )}
                      {entry.kind === 'publication' && (
                        <Button onClick={() => setManagedKey(key)}>
                          {copy(registry.data?.local ? '管理共享' : '服务设置')}
                        </Button>
                      )}
                      {entry.kind === 'embedded' &&
                        entry.serviceKey === 'keeco.memory' &&
                        registry.data?.local && (
                          <Button onClick={() => setManagedKey(key)}>{copy('管理共享')}</Button>
                        )}
                      {entry.kind === 'embedded' && (
                        <Link to={entry.managementPath}>
                          {copy('管理服务')} <ArrowUpRight aria-hidden size={14} />
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {!!sources.length && (
        <section className="mcp-registry-group">
          <header className="mcp-group-heading">
            <h2>{copy('客户端配置来源')}</h2>
          </header>
          <ul className="mcp-service-list">
            {sources.map((source) => {
              const connection = source.installationId
                ? externalConnections.get(source.installationId)
                : undefined;
              return (
                <li className="mcp-service-row" key={source.id}>
                  <div className="mcp-service-identity">
                    <McpFrameworkIcon framework={source.framework} />
                    <div>
                      <ServiceTitle name={source.name} role="client" />
                      <small>
                        {mcpFrameworkNames[source.framework]} · {source.transport}
                      </small>
                    </div>
                  </div>
                  <div className="mcp-service-source">
                    <span>
                      {copy(
                        !source.enabled
                          ? '来源已停用'
                          : connection?.kind === 'connection' && connection.connected
                            ? '已连接'
                            : '已登记'
                      )}
                    </span>
                    {source.origin && <small>{source.origin}</small>}
                    {source.enabled && !connection && (
                      <small>{copy('请通过「添加 MCP 服务」配置连接')}</small>
                    )}
                  </div>
                  {connection && (
                    <div className="mcp-service-actions">
                      <Button onClick={() => setManagedKey(serviceIdentifier(connection))}>
                        {copy('连接设置')}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {managed && (
        <McpServiceDrawer
          key={managedKey}
          entry={managed}
          name={localText(managed.name, language)}
          ownerKey={ownerKey}
          local={Boolean(registry.data.local)}
          onClose={() => setManagedKey(null)}
        />
      )}
    </div>
  );
}
