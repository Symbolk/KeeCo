import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { BookOpen, ChevronRight, Plug } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { queryKeys, useSelfSkills } from '@keeco/shared/hooks';
import { useSelfAgentPlugins } from '../../shared/hooks/agentLifecycle';
import { pluginMarketApi } from '@keeco/shared/api';
import { CatalogItem } from '@keeco/components/advanced';
import { marketPluginHref, marketSkillHref } from './marketRoutes';
import {
  resolveAgentPlugin,
  resolveAgentSkill,
  type AgentResourceRow
} from './agentResourceResolution';
import './MarketAgentResources.css';

export function MarketAgentResources({ plugins, skills }: { plugins: string[]; skills: string[] }) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const skillsQuery = useSelfSkills({ enabled: skills.length > 0 });
  const pluginsQuery = useSelfAgentPlugins({ enabled: plugins.length > 0 });
  const catalog = useInfiniteQuery({
    queryKey: [...queryKeys.pluginMarket.catalog(user?.tenantId ?? ''), 'pages'],
    initialPageParam: '',
    queryFn: ({ signal, pageParam }) =>
      pluginMarketApi.listEnterpriseCatalog({ cursor: pageParam || undefined }, signal),
    getNextPageParam: (page) => page.nextCursor || undefined,
    enabled: plugins.length > 0 && Boolean(user?.tenantId)
  });
  // Reuse the store's paginated cache, including later pages before deciding a match is unique.
  useEffect(() => {
    if (plugins.length && catalog.hasNextPage && !catalog.isFetching && !catalog.isError)
      void catalog.fetchNextPage();
  }, [
    plugins.length,
    catalog.hasNextPage,
    catalog.isFetching,
    catalog.isError,
    catalog.fetchNextPage
  ]);
  const documents = catalog.data?.pages.flatMap((page) => page.items) ?? [];
  const pluginLoading =
    pluginsQuery.isLoading || catalog.isLoading || Boolean(catalog.hasNextPage && !catalog.isError);
  return (
    <div className="market-agent-resources">
      <ResourceSection
        kind="plugin"
        label={interfaceCopy('插件')}
        ids={plugins}
        loading={pluginLoading}
        error={Boolean(pluginsQuery.error || catalog.error)}
        onRetry={() => {
          void pluginsQuery.refetch();
          void catalog.refetch();
        }}
        resolve={(id) =>
          resolveAgentPlugin(
            id,
            pluginsQuery.data ?? [],
            documents,
            !catalog.hasNextPage && !catalog.error
          )
        }
      />
      <ResourceSection
        kind="skill"
        label={interfaceCopy('技能')}
        ids={skills}
        loading={skillsQuery.isLoading}
        error={Boolean(skillsQuery.error)}
        onRetry={() => void skillsQuery.refetch()}
        resolve={(id) => resolveAgentSkill(id, skillsQuery.data ?? [])}
      />
    </div>
  );
}

function ResourceSection({
  kind,
  label,
  ids,
  loading,
  error,
  onRetry,
  resolve
}: {
  kind: 'skill' | 'plugin';
  label: string;
  ids: string[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  resolve: (id: string) => AgentResourceRow | undefined;
}) {
  useInterfaceLanguage();
  const location = useLocation();
  const uniqueIds = [...new Set(ids)];
  const Icon = kind === 'plugin' ? Plug : BookOpen;
  const returnState = {
    marketReturnTo: { pathname: location.pathname, search: location.search, state: location.state }
  };
  return (
    <section
      className="market-agent-resource-section"
      aria-label={interfaceCopy('关联{{v0}}', { v0: label })}
    >
      <header>
        <h2>
          {label}
          <span>{uniqueIds.length}</span>
        </h2>
        <Link to={`/market/${kind === 'plugin' ? 'plugins' : 'skills'}`} state={returnState}>
          {interfaceCopy('浏览全部')}
          {label}
          <ChevronRight size={14} aria-hidden />
        </Link>
      </header>
      {uniqueIds.length === 0 ? (
        <p className="market-agent-resource-empty">
          {interfaceCopy('未关联')}
          {label}
        </p>
      ) : (
        <>
          {error && (
            <p className="market-agent-resource-empty" role="alert">
              {interfaceCopy('暂时无法读取')}
              {label}
              {interfaceCopy('目录')}{' '}
              <ControlButton htmlType="button" onClick={onRetry}>
                {interfaceCopy('重试')}
              </ControlButton>
            </p>
          )}
          <ul>
            {uniqueIds.map((id, index) => {
              const resource = resolve(id);
              const href = resource?.skillId
                ? marketSkillHref(resource.skillId)
                : resource?.plugin
                  ? marketPluginHref(resource.plugin.packageKey, resource.plugin.sourceNamespace)
                  : undefined;
              const row = (
                <CatalogItem
                  className="market-agent-resource-row"
                  resource
                  iconTone="muted"
                  item={{
                    title:
                      resource?.name ||
                      (loading
                        ? interfaceCopy('正在读取…')
                        : interfaceCopy('未找到{{v0}} {{v1}}', { v0: label, v1: index + 1 })),
                    description:
                      resource?.description ||
                      (loading
                        ? interfaceCopy('正在读取资源信息')
                        : interfaceCopy('当前可见目录中暂无此资源的详情')),
                    icon: <Icon size={20} strokeWidth={1.65} />,
                    source: resource?.source || '',
                    status: resource?.status
                  }}
                  actions={href ? <ChevronRight size={17} aria-hidden /> : undefined}
                />
              );
              return (
                <li key={id}>
                  {href ? (
                    <Link
                      className="market-agent-resource-link"
                      to={href}
                      state={returnState}
                      aria-label={interfaceCopy('查看{{v0}}', { v0: resource?.name })}
                    >
                      {row}
                    </Link>
                  ) : (
                    row
                  )}
                  {!resource && !loading && (
                    <Disclosure className="market-agent-resource-reference">
                      <Disclosure.Summary>{interfaceCopy('资源引用')}</Disclosure.Summary>
                      <code>{id}</code>
                    </Disclosure>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
