import { useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  ContentState,
  GlobalTagList,
  IconButton,
  Popover,
  ProductTags,
  Select
} from '@keeco/components/basic';
import { ChevronDown, Ellipsis, Plus, Settings2, SlidersHorizontal } from 'lucide-react';
import { SidebarLink } from '@keeco/components/advanced/SidebarNavigation';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { CapabilitySidebarContent } from '../workspace/CapabilitiesWorkspace';
import { StandardPluginImportModal } from './StandardPluginImportModal';
import { CommunityPluginDirectory } from './CommunityPluginDirectory';
import { catalogStatus, catalogStatusLabel, PluginCatalogStatus } from './PluginCatalogStatus';
import { PluginMarketSource } from './PluginMarketSource';
import { PublishedPluginResourceRecord } from './PublishedPluginResourceRecord';
import {
  loadPublishedPluginResources,
  resourceStatus,
  type PublishedPluginKind
} from './publishedPluginResources';
import { PluginLibraryRecord } from './PluginLibraryRecord';
import { PluginMark } from './PluginLibraryMark';
import { LingjiPreview } from '../plugins/catalog/LingjiPreview';
import { capabilityHref } from './capabilities/capabilityNavigation';
import { ExternalAgentsCatalog } from './capabilities/ExternalAgentsCatalog';
import { CustomConnectors } from './CustomConnectors';
import { FrameworkSkills } from './FrameworkSkills';
import { ArchivedPackages } from './ArchivedPackages';
import type { CapabilityCategory } from '../workspace/capabilitySections';
import {
  catalogGroups,
  pluginCatalog,
  packageProductTags,
  packageKeywords,
  pluginLibrarySections,
  pluginName,
  localText,
  type PluginPackage as Package,
  type BuiltinOffer as Offer
} from './pluginLibraryPresentation';
import { standardPluginActionFailure } from '../plugins/catalog/standardFailure';
import './capabilities/CapabilityCatalog.css';
import './PluginLibraryPage.css';

type Installation = { installation: { id: string; observedState: string }; revision: Package };
/** Package discovery and installation share the same owner-scoped lifecycle for both formats. */
export function PluginLibraryPage({
  category,
  management = false
}: {
  category: Exclude<CapabilityCategory, 'protocols'>;
  management?: boolean;
}) {
  const label = { agents: '智能体', skills: '技能', mcp: 'MCP', plugins: '插件' }[category];
  const [connectorOpen, setConnectorOpen] = useState(false);
  const language = useInterfaceLanguage();
  const { user } = useAuth();
  const client = useQueryClient();
  const go = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const selected = params.get('plugin');
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState(false);
  const key = ['plugin-installations', authSubjectId(user), user?.tenantId];
  const query = useQuery({
    queryKey: key,
    retry: false,
    queryFn: async ({ signal }) => {
      const [packages, installations, capabilities] = await Promise.all([
        apiGet<{ packages: Package[]; builtins?: Offer[] }>('/api/v1/standard-plugins/packages', {
          signal
        }),
        apiGet<Installation[]>('/api/v1/standard-plugins/installations', { signal }),
        apiGet<{ import: boolean; catalog: boolean }>('/api/v1/standard-plugins/capabilities', {
          signal
        }).catch((cause: unknown) => {
          if (cause instanceof ApiError && cause.status === 403)
            return { import: false, catalog: true };
          throw cause;
        })
      ]);
      return {
        packages: packages.packages,
        offers: packages.builtins ?? [],
        capabilities,
        installations: installations.filter(
          (row) => row.installation.observedState !== 'tombstoned'
        )
      };
    }
  });
  const resourceKinds: PublishedPluginKind[] =
    category === 'agents'
      ? ['agent']
      : category === 'skills'
        ? ['skill']
        : category === 'plugins'
          ? ['skill', 'agent']
          : [];
  const resourceScope = [
    'published-plugin-resources',
    authSubjectId(user) ?? '',
    user?.tenantId ?? ''
  ];
  const resources = useQuery({
    queryKey: [...resourceScope, category],
    enabled: !!user && resourceKinds.length > 0,
    retry: false,
    queryFn: ({ signal }) => loadPublishedPluginResources(resourceKinds, signal)
  });
  const base = management ? `/settings/capabilities/${category}` : `/market/${category}`;
  const href = (plugin: string | null, settings = management, tab: string | null = null) =>
    capabilityHref(
      params,
      { plugin, tab },
      settings ? `/settings/capabilities/${category}` : `/market/${category}`
    );
  const change = (values: Record<string, string | null>, replace = false) =>
    setParams(new URLSearchParams(capabilityHref(params, values, '').slice(1)), {
      replace,
      state: location.state
    });
  const navigate = (packageKey?: string) =>
    go(href(packageKey ?? null, false), { state: location.state });
  const operate = async (run: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await run();
      await client.invalidateQueries({ queryKey: key });
    } catch (cause) {
      setError(standardPluginActionFailure(cause));
    } finally {
      setBusy(false);
    }
  };
  const install = async (pkg: Package) => {
    if (!user) return;
    if (pkg.builtin)
      await apiCommand(
        `/api/v1/standard-plugins/builtins/${encodeURIComponent(pkg.builtin)}/install`,
        {}
      );
    else
      await apiCommand('/api/v1/standard-plugins/installations', {
        packageId: pkg.packageId,
        idempotencyKey: createClientIdempotencyKey('plugin-install'),
        scopeKind: 'user'
      });
    if (!management) navigate(pkg.packageKey);
  };
  const catalog = [
    ...pluginCatalog(query.data?.packages ?? [], query.data?.offers ?? []),
    ...(resources.data?.packages ?? [])
  ].filter((pkg) => {
    if (category === 'skills')
      return !!pkg.contents?.skills.length || pkg.components.some((c) => c.kind === 'agent-skill');
    if (category === 'agents')
      return (
        !!pkg.contents?.agents?.length ||
        pkg.components.some((c) => c.kind === 'agent' || c.kind === 'agent-adapter')
      );
    if (category === 'mcp')
      return pkg.sharesMcpTools || pkg.components.some((c) => c.kind === 'mcp-server');
    return true;
  });
  const detail = catalog.find((pkg) => pkg.packageKey === selected);
  const resourceInstalls = (pkg: Package) =>
    resources.data?.installations.filter((row) => row.itemId === pkg.resource?.item.id) ?? [];
  const installs = (pkg: Package) =>
    pkg.resource
      ? resourceInstalls(pkg).map((row) => ({
          installation: { id: row.id, observedState: resourceStatus(row) },
          revision: pkg
        }))
      : (query.data?.installations.filter((row) => row.revision.packageKey === pkg.packageKey) ??
        []);
  const installed = catalog.filter((pkg) => installs(pkg).length);
  const search = params.get('q') ?? params.get('search') ?? '';
  const group = params.get('group');
  const installedOnly = management || (params.get('view') ?? params.get('section')) === 'installed';
  const isPluginDirectory = category === 'plugins';
  const community = isPluginDirectory && !management && params.get('view') === 'community';
  const status = isPluginDirectory && !community ? (params.get('status') ?? '') : '';
  const candidates = installedOnly ? installed : catalog;
  const { filters, sections: groupedSections } = pluginLibrarySections(
    candidates,
    language,
    installedOnly,
    group,
    search,
    category === 'plugins'
  );
  const sections = status
    ? groupedSections
        .map((section) => ({
          ...section,
          rows: section.rows.filter(
            (row) => 'pkg' in row && catalogStatus(installs(row.pkg), row.pkg.digest) === status
          )
        }))
        .filter((section) => section.rows.length > 0)
    : groupedSections;
  const states = [...new Set(candidates.map((pkg) => catalogStatus(installs(pkg), pkg.digest)))];
  if (status && !states.includes(status)) states.push(status);
  const clearFilters = () => change({ group: null, q: null, search: null, status: null });
  const state = location.state as { pluginFocus?: string; pluginScroll?: number } | null;
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (
      selected ||
      (!query.data && !resources.data) ||
      !state?.pluginFocus ||
      focus.current === location.key
    )
      return;
    focus.current = location.key;
    const row = [
      ...(list.current?.querySelectorAll<HTMLAnchorElement>('[data-plugin-key]') ?? [])
    ].find((a) => a.dataset.pluginKey === state.pluginFocus);
    const scroller = list.current?.closest('.capabilities-content');
    if (scroller) scroller.scrollTop = state.pluginScroll ?? 0;
    row?.focus({ preventScroll: true });
  }, [selected, query.data, resources.data, state, location.key]);
  const context = (pkg: Package) => ({
    pluginFocus: pkg.packageKey,
    pluginScroll: list.current?.closest('.capabilities-content')?.scrollTop ?? 0
  });
  const [menu, setMenu] = useState<string | null>(null);
  const manage = (pkg: Package) => {
    setMenu(null);
    go(href(pkg.packageKey, true), { state: selected ? state : context(pkg) });
  };
  if (selected && params.get('tab') === 'permissions')
    return <Navigate replace to={href(selected, true, null)} state={state} />;
  const externalAgents =
    category === 'agents' && !selected ? (
      <ExternalAgentsCatalog
        search={search}
        installedOnly={installedOnly}
        management={management}
      />
    ) : null;
  if (externalAgents && params.has('external'))
    return (
      <ProPageContainer title={false} className="application-store">
        {externalAgents}
      </ProPageContainer>
    );
  const page = (
    <ProPageContainer
      className={
        'application-store plugin-library-page' +
        (isPluginDirectory ? ' plugin-catalog-surface' : '') +
        (management ? ' capability-settings' : '')
      }
      title={false}
      breadcrumbRender={false}
    >
      {error && <p role="alert">{error}</p>}
      {query.isPending && <ContentState busy title={copy('正在读取插件')} />}
      {query.isError && (
        <ContentState
          title={copy('无法读取插件')}
          tone="error"
          actions={<Button onClick={() => void query.refetch()}>{copy('重试')}</Button>}
        />
      )}
      {resources.isError && (
        <ContentState
          tone="error"
          title={copy('无法读取已发布的技能和智能体')}
          actions={<Button onClick={() => void resources.refetch()}>{copy('重试')}</Button>}
        />
      )}
      {!query.data && !resources.data && externalAgents}
      {(query.data || resources.data) &&
        (selected ? (
          detail?.resource ? (
            <PublishedPluginResourceRecord
              key={JSON.stringify([resourceScope, selected])}
              detail={detail.resource}
              installations={resourceInstalls(detail)}
              scope={resourceScope}
              onBack={() => go(href(null), { state })}
            />
          ) : detail ? (
            <PluginLibraryRecord
              key={JSON.stringify([selected, management])}
              pkg={detail}
              installations={installs(detail)}
              management={management}
              onBack={() => go(href(null), { state })}
              onManage={() => manage(detail)}
              onDetail={() => navigate(detail.packageKey)}
              onInstall={() => void operate(() => install(detail))}
              busy={busy || query.isError}
            />
          ) : (
            <ContentState
              busy={selected.startsWith('resource:') && resources.isFetching}
              title={copy(
                selected.startsWith('resource:') && resources.isFetching
                  ? '正在读取插件'
                  : '找不到此插件'
              )}
              actions={
                <Button onClick={() => go(href(null), { state })}>{copy('返回目录')}</Button>
              }
            />
          )
        ) : (
          <div
            ref={list}
            className={isPluginDirectory && !management ? 'plugin-directory' : undefined}
          >
            <header className="application-header">
              <div className="application-header-copy">
                <h1>
                  {management
                    ? copy('已安装{{v0}}', { v0: copy(label) })
                    : copy(isPluginDirectory ? '插件目录' : label)}
                </h1>
              </div>
              <div className="application-header-actions">
                {!management && (
                  <IconButton
                    label={copy('插件设置')}
                    icon={<Settings2 size={16} />}
                    onClick={() => go(href(null, true))}
                  />
                )}
                {management ? (
                  <Button onClick={() => go(href(null, false))}>{copy('浏览目录')}</Button>
                ) : (
                  query.data?.capabilities.import && (
                    <Popover
                      trigger="click"
                      placement="bottomRight"
                      open={menu === 'add'}
                      onOpenChange={(open) => setMenu(open ? 'add' : null)}
                      content={
                        <div className="plugin-action-menu">
                          {category === 'mcp' && (
                            <Button
                              type="text"
                              onClick={() => {
                                setMenu(null);
                                setConnectorOpen(true);
                              }}
                            >
                              {copy('添加 MCP 服务')}
                            </Button>
                          )}
                          <Button
                            type="text"
                            onClick={() => {
                              setMenu(null);
                              setImporting(true);
                            }}
                          >
                            {copy('从本地导入')}
                          </Button>
                          <Button
                            type="text"
                            onClick={() => {
                              setMenu(null);
                              setSource(true);
                            }}
                          >
                            {copy('DSH 插件市场')}
                          </Button>
                        </div>
                      }
                    >
                      <Button type="primary" disabled={busy}>
                        {copy('添加')} <ChevronDown size={14} />
                      </Button>
                    </Popover>
                  )
                )}
              </div>
            </header>
            {!management && (
              <nav className="application-navigation" aria-label={copy('目录视图')}>
                <Link
                  to={capabilityHref(
                    params,
                    { view: null, section: null, group: null, status: null },
                    base
                  )}
                  aria-current={!installedOnly && !community ? 'page' : undefined}
                >
                  {copy(category === 'plugins' ? '发现插件' : '全部')}
                </Link>
                <Link
                  to={capabilityHref(
                    params,
                    { view: 'installed', section: null, group: null, status: null },
                    base
                  )}
                  aria-current={installedOnly ? 'page' : undefined}
                >
                  {copy('已安装')} · {installed.length}
                </Link>
                {isPluginDirectory && (
                  <Link
                    to={capabilityHref(
                      params,
                      { view: 'community', section: null, group: null, status: null },
                      base
                    )}
                    aria-current={community ? 'page' : undefined}
                  >
                    {copy('灵玑社区')}
                  </Link>
                )}
              </nav>
            )}
            <div className="plugin-directory-toolbar">
              <div className="application-search">
                <UnifiedSearchInput
                  aria-label={copy('搜索{{v0}}', { v0: copy(label) })}
                  value={search}
                  onChange={(q) => change({ q, search: null }, true)}
                  placeholder={copy('搜索{{v0}}', { v0: copy(label) })}
                />
              </div>
              {isPluginDirectory && !community && (
                <Select
                  aria-label={copy('插件状态')}
                  value={status}
                  options={[
                    { value: '', label: copy('全部状态') },
                    ...states.map((value) => ({ value, label: catalogStatusLabel(value) }))
                  ]}
                  onChange={(value) => change({ status: value || null })}
                />
              )}
              {!community && (
                <Popover
                  trigger="click"
                  placement="bottomRight"
                  content={
                    <label className="application-filters">
                      {copy('插件分类')}
                      <Select
                        value={group ?? ''}
                        aria-label={copy('插件分类')}
                        options={[
                          { value: '', label: copy('全部分类') },
                          ...filters.map(([value, label]) => ({
                            value,
                            label: copy(label)
                          }))
                        ]}
                        onChange={(value) => change({ group: value })}
                      />
                    </label>
                  }
                >
                  <IconButton label={copy('筛选插件')} icon={<SlidersHorizontal size={16} />} />
                </Popover>
              )}
            </div>
            {externalAgents}
            {!management && category === 'skills' && user?.kind === 'local-owner' && (
              <FrameworkSkills owner={`local-owner:${user.ownerId}`} />
            )}
            {source && !management && query.data?.capabilities.import && (
              <>
                <Button type="text" onClick={() => setSource(false)}>
                  {copy('收起市场')}
                </Button>
                <PluginMarketSource busy={busy} operate={operate} install={install} />
              </>
            )}
            {management && !selected && category === 'plugins' && user && authSubjectId(user) && (
              <ArchivedPackages
                key={user.kind + ':' + authSubjectId(user)}
                owner={user.kind + ':' + authSubjectId(user)}
                onImported={(packageKey) => {
                  void client.invalidateQueries({ queryKey: key });
                  navigate(packageKey);
                }}
              />
            )}
            {group && (
              <Button className="plugin-filter-chip" onClick={() => change({ group: null })}>
                {copy('清除筛选')} ·{' '}
                {copy(catalogGroups[group as keyof typeof catalogGroups] ?? '插件分类')}
              </Button>
            )}
            {community ? (
              <CommunityPluginDirectory search={search} clear={clearFilters} />
            ) : (
              <div className="application-catalog-groups" aria-label={copy('插件库')}>
                {sections.map(({ key, label, rows }) => (
                  <section className="application-catalog-group" key={key}>
                    <h2>{copy(label)}</h2>
                    <ul className="application-list">
                      {rows.map((row) => {
                        const { name } = row;
                        if (!('pkg' in row))
                          return (
                            <li key={row.preview.key} className="application-row">
                              <LingjiPreview entry={row.preview} directory={isPluginDirectory} />
                            </li>
                          );
                        const pkg = row.pkg;
                        const keywords = packageKeywords(pkg);
                        const installations = installs(pkg);
                        const hasInstall = installations.length > 0;
                        return (
                          <li key={pkg.packageKey} className="application-row">
                            <Link
                              className="application-row-main"
                              data-plugin-key={pkg.packageKey}
                              to={href(pkg.packageKey)}
                              onClick={(event) => {
                                if (
                                  event.button ||
                                  event.metaKey ||
                                  event.ctrlKey ||
                                  event.shiftKey ||
                                  event.altKey
                                )
                                  return;
                                event.preventDefault();
                                go(href(pkg.packageKey), { state: context(pkg) });
                              }}
                            >
                              <span className="application-row-mark" aria-hidden>
                                <PluginMark pkg={pkg} />
                              </span>
                              <span className="application-row-copy">
                                <span className="application-row-title">
                                  <strong>{name}</strong>
                                  {isPluginDirectory && (
                                    <PluginCatalogStatus
                                      state={catalogStatus(installations, pkg.digest)}
                                    />
                                  )}
                                </span>
                                <span className="plugin-card-summary">
                                  {localText(pkg.summary, language) ||
                                    pkg.originalVersion ||
                                    pkg.packageKey}
                                </span>
                                {(packageProductTags(pkg).length > 0 || keywords.length > 0) && (
                                  <span className="plugin-card-tags">
                                    <ProductTags tags={packageProductTags(pkg)} />
                                    {keywords.length > 0 && (
                                      <GlobalTagList
                                        labels={isPluginDirectory ? keywords.slice(0, 2) : keywords}
                                        size="small"
                                      />
                                    )}
                                  </span>
                                )}
                              </span>
                            </Link>
                            {hasInstall ? (
                              <Popover
                                trigger="click"
                                placement="bottomRight"
                                open={menu === pkg.packageKey}
                                onOpenChange={(open) => setMenu(open ? pkg.packageKey : null)}
                                content={
                                  <div className="plugin-action-menu">
                                    <Button
                                      type="text"
                                      onClick={() => {
                                        setMenu(null);
                                        go(href(pkg.packageKey, false), { state: context(pkg) });
                                      }}
                                    >
                                      {copy('查看详情')}
                                    </Button>
                                    <Button type="text" onClick={() => manage(pkg)}>
                                      {copy('管理插件')}
                                    </Button>
                                  </div>
                                }
                              >
                                <IconButton
                                  label={copy('{{v0}}的更多操作', { v0: name })}
                                  icon={<Ellipsis size={18} />}
                                />
                              </Popover>
                            ) : (
                              <IconButton
                                label={copy('安装{{v0}}', { v0: name })}
                                icon={<Plus size={18} />}
                                disabled={busy || query.isError}
                                onClick={() =>
                                  pkg.resource
                                    ? navigate(pkg.packageKey)
                                    : void operate(() => install(pkg))
                                }
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
            {isPluginDirectory && !community && !management && sections.length > 0 && (
              <p className="plugin-directory-count">
                {copy('共 {{count}} 个插件', {
                  count: sections.reduce((sum, section) => sum + section.rows.length, 0)
                })}
              </p>
            )}
            {!community && !sections.length && !resources.isFetching && category !== 'agents' && (
              <ContentState
                title={copy(search || group || status ? '没有匹配的插件' : '此分类暂无可用内容')}
                actions={
                  search || group || status ? (
                    <Button onClick={clearFilters}>{copy('清除筛选')}</Button>
                  ) : undefined
                }
              />
            )}
          </div>
        ))}
      {category === 'mcp' && (
        <CustomConnectors
          open={connectorOpen}
          mcpOnly
          onClose={() => setConnectorOpen(false)}
          onConnected={() => void query.refetch()}
        />
      )}
      {importing && (
        <StandardPluginImportModal
          onClose={() => setImporting(false)}
          onImported={(pkg) => {
            setImporting(false);
            go(
              capabilityHref(new URLSearchParams(), { plugin: pkg.packageKey }, '/market/plugins')
            );
            void client.invalidateQueries({ queryKey: key });
          }}
        />
      )}
    </ProPageContainer>
  );
  if (management) return page;
  return (
    <>
      <CapabilitySidebarContent>
        {installed.length > 0 && (
          <div className="plugin-shortcuts">
            <h3>{copy('已安装')}</h3>
            <nav aria-label={copy('已安装插件')}>
              {installed.map((pkg) => (
                <SidebarLink
                  key={pkg.packageKey}
                  to={href(pkg.packageKey, false)}
                  aria-current={selected === pkg.packageKey ? 'page' : undefined}
                >
                  <PluginMark pkg={pkg} />
                  <span>{pluginName(pkg, language)}</span>
                </SidebarLink>
              ))}
            </nav>
          </div>
        )}
      </CapabilitySidebarContent>
      {page}
    </>
  );
}
