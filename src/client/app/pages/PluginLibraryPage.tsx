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
import { pluginCategoryLabels } from '@keeco/components/basic/ProductTags';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { useAuth } from '@keeco/shared/auth';
import { externalAgentIcons } from '@keeco/shared/assets/logos/coding-agents';
import { externalAgentProviderSchema } from '@keeco/contracts';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ListToolbar, PageHeader } from '@keeco/components/advanced/PageSkeletons';
import {
  CapabilityCatalogHeader,
  CapabilitySidebarContent
} from '../workspace/CapabilitiesWorkspace';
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
import {
  capabilityMembers,
  inventoryMatches,
  pluginInventory,
  type CatalogInstall,
  type InventoryRow
} from './capabilityInventory';
import {
  CapabilityMemberMark,
  CapabilityMemberRecord,
  CapabilityMemberSection
} from './CapabilityMemberRecord';
import { PluginLibraryRecord } from './PluginLibraryRecord';
import { PluginMark } from './PluginLibraryMark';
import { LingjiPreview } from '../plugins/catalog/LingjiPreview';
import { capabilityHref } from './capabilities/capabilityNavigation';
import {
  ExternalAgentsCatalog,
  localAgentStatusLabel,
  matchesExternalAgent,
  useExternalAgentDirectory
} from './capabilities/ExternalAgentsCatalog';
import { McpRegistrationDialog } from './McpRegistrationDialog';
import { CapabilitySourceTag } from './CapabilitySourceTag';
import { FrameworkSkillDisclosure } from './FrameworkSkills';
import { ArchivedPackages } from './ArchivedPackages';
import { catalogCopy, type CatalogCategory } from '../workspace/capabilitySections';
import {
  catalogGroups,
  pluginCatalog,
  suppliesCategory,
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
import './capabilities/CapabilityDetail.css';
import './PluginLibraryPage.css';

/** Package discovery and installation share the same owner-scoped lifecycle for both formats. */
export function PluginLibraryPage({
  category,
  management = false
}: {
  category: CatalogCategory;
  management?: boolean;
}) {
  const labels = catalogCopy[category];
  const label = labels.name;
  const [connectorOpen, setConnectorOpen] = useState(false);
  const language = useInterfaceLanguage();
  const { user } = useAuth();
  const client = useQueryClient();
  const go = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const selected = params.get('plugin');
  const community = !selected && !management && params.get('view') === 'community';
  const hasFrameworks = category === 'skills' && user?.kind === 'local-owner' && !management;
  const inventoryCategory = category === 'skills' || category === 'mcp' ? category : null;
  const view = params.get('view') ?? params.get('section');
  const connectedOnly = !management && category === 'mcp' && view === 'connected';
  const frameworkBookmark = hasFrameworks && view === 'frameworks';
  const browsing = !community;
  const externalSelected =
    category === 'agents' &&
    !selected &&
    externalAgentProviderSchema.safeParse(params.get('external')).success;
  const externalDirectory = useExternalAgentDirectory(category === 'agents', externalSelected);
  const frameworkOrigin = frameworkBookmark ? params.get('origin') : null;
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState(false);
  const key = ['plugin-installations', authSubjectId(user), user?.tenantId];
  const query = useQuery({
    queryKey: [...key, inventoryCategory],
    retry: false,
    queryFn: async ({ signal }) => {
      const [packages, installations, capabilities] = await Promise.all([
        apiGet<{ packages: Package[]; builtins?: Offer[] }>('/api/v1/standard-plugins/packages', {
          signal
        }),
        apiGet<CatalogInstall[]>('/api/v1/standard-plugins/installations', {
          signal,
          ...(inventoryCategory ? { query: { inventory: inventoryCategory } } : {})
        }),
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
      {
        plugin,
        tab,
        external: null,
        ...(plugin && plugin === selected
          ? {}
          : { installation: null, member: null, service: null })
      },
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
    if (!management)
      go(
        capabilityHref(
          params,
          { plugin: pkg.packageKey },
          suppliesCategory(pkg, category) ? base : '/market/plugins'
        ),
        { state: context(pkg.packageKey) }
      );
  };
  const packages = [
    ...pluginCatalog(query.data?.packages ?? [], query.data?.offers ?? []),
    ...(resources.data?.packages ?? [])
  ].filter((pkg) => suppliesCategory(pkg, category));
  const catalog = packages.filter(
    (pkg) =>
      (pkg.hostKey ?? pkg.builtin) !== 'http-request' &&
      pkg.packageKey !== '@keeco/bundle-http-request'
  );
  const inventory = inventoryCategory
    ? pluginInventory(
        inventoryCategory,
        query.data?.packages ?? [],
        query.data?.installations ?? [],
        language
      )
    : [];
  // Outbound sharing grants are configured access, not evidence of a connected server.
  const connected = inventory.filter((row) => row.state === 'connected');
  const releaseMembers = (pkg: Package) =>
    inventoryCategory
      ? capabilityMembers(inventoryCategory, pkg, language).map(
          (offer) =>
            inventory.find(
              (row) => row.pkg.packageId === pkg.packageId && row.member?.key === offer.member?.key
            ) ?? offer
        )
      : [];
  const mcpDiscovery = category === 'mcp' ? catalog.flatMap(releaseMembers) : [];
  const selectedPackage = packages.find((pkg) => pkg.packageKey === selected);
  const legacyMembers =
    selectedPackage && !selectedPackage.resource ? releaseMembers(selectedPackage) : [];
  const inventoryHref = (row: InventoryRow) =>
    capabilityHref(
      params,
      {
        plugin: row.pkg.packageKey,
        installation: row.installationId,
        member: row.member?.key ?? null,
        service: row.member ? null : 'shared',
        external: null,
        tab: null
      },
      base
    );
  const memberSelected =
    !!inventoryCategory &&
    !!selected &&
    (params.has('installation') || params.has('member') || params.has('service'));
  const pinned = memberSelected
    ? (params.has('installation') ? inventory : legacyMembers).find(
        (row) =>
          (!params.has('installation') || row.installationId === params.get('installation')) &&
          row.pkg.packageKey === selected &&
          (row.member?.key ?? null) === params.get('member')
      )
    : legacyMembers.length === 1
      ? legacyMembers[0]
      : undefined;
  // A saved link can still manage an existing HTTP installation.
  const detail = memberSelected
    ? pinned?.pkg
    : (catalog.find((pkg) => pkg.packageKey === selected) ??
      (query.data?.installations.some(({ revision }) => revision.packageKey === selected)
        ? packages.find((pkg) => pkg.packageKey === selected)
        : undefined));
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
  const installed = catalog.filter(
    (pkg) => (!inventoryCategory || pkg.resource) && installs(pkg).length
  );
  const search = params.get('q') ?? params.get('search') ?? '';
  const installedOnly = management || frameworkBookmark || view === 'installed';
  const isPluginDirectory = category === 'plugins';
  const requestedGroup = params.get('group');
  const group =
    !isPluginDirectory || !requestedGroup
      ? requestedGroup
      : requestedGroup === 'lingji'
        ? 'lingji-zone'
        : Object.hasOwn(pluginCategoryLabels, requestedGroup)
          ? requestedGroup
          : null;
  const catalogReady = Boolean(query.data || resources.data);
  const status = browsing ? (params.get('status') ?? '') : '';
  const external = externalDirectory.records;
  const localCandidates = external?.filter((agent) => !installedOnly || agent.installed);
  const showLocal = browsing && category === 'agents' && (!group || group === 'local');
  const localRows = showLocal
    ? localCandidates?.filter(
        (agent) =>
          (!status || externalDirectory.statusOf(agent) === status) &&
          matchesExternalAgent(agent, search)
      )
    : undefined;
  const installedLocal = external?.filter((agent) => agent.installed) ?? [];
  const installedCount = installed.length + installedLocal.length + inventory.length;
  const inventoryCandidates = connectedOnly ? connected : installedOnly ? inventory : mcpDiscovery;
  const inventoryRows = inventoryCandidates.filter(
    (row) =>
      (!group || group === 'installed-members') &&
      (!status || status === row.state) &&
      inventoryMatches(row, search)
  );
  const candidates = connectedOnly
    ? []
    : installedOnly
      ? installed
      : category === 'skills'
        ? catalog.filter((pkg) => pkg.resource && resources.data?.listedIds.has(pkg.packageId))
        : category === 'mcp'
          ? []
          : catalog;
  const { filters, sections: groupedSections } = pluginLibrarySections(
    candidates,
    category,
    language,
    installedOnly,
    group,
    search,
    isPluginDirectory && !!query.data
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
  const selectionQuery = selected?.startsWith('resource:') ? resources : query;
  const resultCount =
    inventoryRows.length +
    sections.reduce((sum, section) => sum + section.rows.length, 0) +
    (localRows?.length ?? 0);
  const states = [
    ...new Set([
      ...inventoryCandidates.map((row) => row.state),
      ...candidates.map((pkg) => catalogStatus(installs(pkg), pkg.digest)),
      ...(localCandidates?.map(externalDirectory.statusOf) ?? [])
    ])
  ];
  const groupLabels: Record<string, string> = isPluginDirectory
    ? pluginCategoryLabels
    : catalogGroups;
  const groupLabel = (value: string) =>
    value === 'installed-members'
      ? category === 'mcp'
        ? 'MCP 服务'
        : '插件提供'
      : value === 'local'
        ? '本机外部智能体'
        : value === 'other'
          ? category === 'skills'
            ? '技能市场'
            : '其他'
          : (groupLabels[value] ?? '分类');
  const filterKeys = filters.map(([key]) => key);
  if (localCandidates?.length) filterKeys.unshift('local');
  if (inventoryCandidates.length) filterKeys.unshift('installed-members');
  if (status && !states.includes(status)) states.push(status);
  const clearFilters = () => change({ group: null, q: null, search: null, status: null });
  const state = location.state as { pluginFocus?: string; pluginScroll?: number } | null;
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (selected || externalSelected || !state?.pluginFocus || focus.current === location.key)
      return;
    const row = [
      ...(list.current?.querySelectorAll<HTMLAnchorElement>('[data-plugin-key]') ?? [])
    ].find((a) => a.dataset.pluginKey === state.pluginFocus);
    if (!row) return;
    focus.current = location.key;
    const scroller = list.current?.closest('.capabilities-content');
    if (scroller) scroller.scrollTop = state.pluginScroll ?? 0;
    row.focus({ preventScroll: true });
  }, [selected, externalSelected, external, query.data, resources.data, state, location.key]);
  const context = (key: string) => ({
    pluginFocus: key,
    pluginScroll: list.current?.closest('.capabilities-content')?.scrollTop ?? 0
  });
  const [menu, setMenu] = useState<string | null>(null);
  const manage = (pkg: Package) => {
    setMenu(null);
    go(href(pkg.packageKey, true), { state: selected ? state : context(pkg.packageKey) });
  };
  if (selected && params.get('tab') === 'permissions')
    return <Navigate replace to={href(selected, true, null)} state={state} />;
  const externalAgents =
    (showLocal || externalSelected) && !selected ? (
      <ExternalAgentsCatalog
        directory={externalDirectory}
        agents={localRows}
        context={context}
        management={management}
      />
    ) : null;
  const CatalogHeader = management ? PageHeader : CapabilityCatalogHeader;
  const page = externalSelected ? (
    <ProPageContainer title={false} className="application-store plugin-library-page">
      {externalAgents}
    </ProPageContainer>
  ) : (
    <ProPageContainer
      className={
        'application-store plugin-library-page plugin-catalog-surface' +
        (management ? ' capability-settings' : '')
      }
      title={false}
      breadcrumbRender={false}
    >
      {error && <p role="alert">{error}</p>}
      {browsing && !selected && (query.isPending || (resources.isLoading && !catalog.length)) && (
        <ContentState busy title={copy('正在读取目录')} />
      )}
      {browsing && query.isError && (
        <ContentState
          title={copy('无法读取目录')}
          tone="error"
          actions={<Button onClick={() => void query.refetch()}>{copy('重试')}</Button>}
        />
      )}
      {browsing && resources.isError && (
        <ContentState
          tone="error"
          title={copy('无法读取已发布的技能和智能体')}
          actions={<Button onClick={() => void resources.refetch()}>{copy('重试')}</Button>}
        />
      )}
      {selected ? (
        detail?.resource ? (
          <PublishedPluginResourceRecord
            pkg={detail}
            key={JSON.stringify([resourceScope, selected])}
            detail={detail.resource}
            icon={<PluginMark pkg={detail} />}
            status={catalogStatus(installs(detail), detail.digest)}
            category={category}
            management={management}
            onManage={() => manage(detail)}
            onDetail={() => navigate(detail.packageKey)}
            installations={resourceInstalls(detail)}
            scope={resourceScope}
            onBack={() => go(href(null), { state })}
          />
        ) : pinned && inventoryCategory ? (
          <CapabilityMemberRecord
            key={pinned.key}
            category={inventoryCategory}
            row={pinned}
            busy={busy || query.isError}
            onBack={() => go(href(null), { state })}
            onManage={() =>
              go(
                capabilityHref(
                  new URLSearchParams(),
                  { plugin: pinned.pkg.packageKey },
                  '/settings/capabilities/plugins'
                )
              )
            }
            onInstall={() => void operate(() => install(pinned.pkg))}
          />
        ) : detail && inventoryCategory && legacyMembers.length ? (
          <>
            <Button onClick={() => go(href(null), { state })}>{copy(labels.back)}</Button>
            <CapabilityMemberSection
              rows={legacyMembers}
              category={inventoryCategory}
              href={inventoryHref}
              context={context}
              heading={copy(labels.name)}
            />
          </>
        ) : detail ? (
          <PluginLibraryRecord
            key={JSON.stringify([selected, management])}
            pkg={detail}
            category={category}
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
            busy={selectionQuery.isFetching}
            title={copy(
              selectionQuery.isFetching
                ? '正在读取目录'
                : selectionQuery.isError
                  ? '无法读取目录'
                  : '找不到此资源'
            )}
            actions={<Button onClick={() => go(href(null), { state })}>{copy('返回目录')}</Button>}
          />
        )
      ) : (
        <div ref={list} className={!management ? 'plugin-directory' : undefined}>
          <CatalogHeader
            title={management ? copy('已安装{{v0}}', { v0: copy(label) }) : copy(labels.title)}
            actions={
              <>
                {!management && (
                  <IconButton
                    label={copy(labels.settings)}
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
                          {category !== 'skills' && (
                            <Button
                              type="text"
                              onClick={() => {
                                setMenu(null);
                                setSource(true);
                              }}
                            >
                              {copy('DSH 插件市场')}
                            </Button>
                          )}
                        </div>
                      }
                    >
                      <Button type="primary" disabled={busy}>
                        {copy('添加')} <ChevronDown size={14} />
                      </Button>
                    </Popover>
                  )
                )}
              </>
            }
          />
          {!management && (
            <nav className="catalog-view-links" aria-label={copy('目录视图')}>
              <Link
                to={capabilityHref(
                  params,
                  { view: null, section: null, group: null, status: null },
                  base
                )}
                aria-current={!installedOnly && !connectedOnly && browsing ? 'page' : undefined}
              >
                {copy(labels.discover)}
              </Link>
              <Link
                to={capabilityHref(
                  params,
                  { view: 'installed', section: null, group: null, status: null },
                  base
                )}
                aria-current={installedOnly ? 'page' : undefined}
              >
                {copy('已安装')}
                {!!query.data &&
                  !query.isError &&
                  !resources.isError &&
                  !resources.isLoading &&
                  (category !== 'agents' ||
                    (externalDirectory.catalog.settled && !externalDirectory.catalog.error)) &&
                  ` · ${installedCount}`}
              </Link>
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
              {category === 'mcp' && (
                <Link
                  to={capabilityHref(
                    params,
                    { view: 'connected', section: null, group: null, status: null },
                    base
                  )}
                  aria-current={connectedOnly ? 'page' : undefined}
                >
                  {copy('已连接')}
                  {query.isSuccess && ` · ${connected.length}`}
                </Link>
              )}
            </nav>
          )}
          <ListToolbar divided={!management}>
            <div className="application-search">
              <UnifiedSearchInput
                aria-label={copy('搜索{{v0}}', { v0: copy(label) })}
                value={search}
                onChange={(q) => change({ q, search: null }, true)}
                placeholder={copy('搜索{{v0}}', { v0: copy(label) })}
              />
            </div>
            {browsing && (
              <Select
                aria-label={copy(isPluginDirectory ? '插件状态' : '安装状态')}
                value={status}
                options={[
                  { value: '', label: copy('全部状态') },
                  ...states.map((value) => ({
                    value,
                    label: value.startsWith('local:')
                      ? localAgentStatusLabel(value)
                      : catalogStatusLabel(value)
                  }))
                ]}
                onChange={(value) => change({ status: value || null })}
              />
            )}
            {browsing && (
              <Popover
                trigger="click"
                placement="bottomRight"
                content={
                  <label className="application-filters">
                    {copy(isPluginDirectory ? '插件分类' : '分类')}
                    <Select
                      value={group ?? ''}
                      aria-label={copy(isPluginDirectory ? '插件分类' : '分类')}
                      options={[
                        { value: '', label: copy('全部分类') },
                        ...filterKeys.map((value) => ({
                          value,
                          label: copy(groupLabel(value))
                        }))
                      ]}
                      onChange={(value) => change({ group: value })}
                    />
                  </label>
                }
              >
                <IconButton
                  label={copy(isPluginDirectory ? '筛选插件' : '筛选')}
                  icon={<SlidersHorizontal size={16} />}
                />
              </Popover>
            )}
          </ListToolbar>
          {installedOnly && hasFrameworks && (
            <FrameworkSkillDisclosure
              key={frameworkOrigin ?? String(frameworkBookmark)}
              owner={`local-owner:${user.ownerId}`}
              initiallyOpen={frameworkBookmark}
              detail={
                frameworkOrigin
                  ? inventory.find((row) => row.pkg.packageId === frameworkOrigin)?.pkg
                  : undefined
              }
            />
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
          {browsing && group && (
            <Button className="plugin-filter-chip" onClick={() => change({ group: null })}>
              {copy('清除筛选')} · {copy(groupLabel(group))}
            </Button>
          )}
          {community ? (
            <CommunityPluginDirectory category={category} search={search} clear={clearFilters} />
          ) : (
            browsing &&
            (catalogReady || category === 'agents') && (
              <div
                className="application-catalog-groups"
                aria-label={copy(isPluginDirectory ? '插件库' : labels.title)}
              >
                {externalAgents}
                {inventoryCategory && inventoryRows.length > 0 && (
                  <CapabilityMemberSection
                    rows={inventoryRows}
                    category={inventoryCategory}
                    href={inventoryHref}
                    context={context}
                    heading={copy(connectedOnly ? '已连接' : installedOnly ? '已安装' : 'MCP 服务')}
                  />
                )}
                {sections.map(({ key, rows }) => (
                  <section className="application-catalog-group" key={key}>
                    <h2>{copy(groupLabel(key))}</h2>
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
                        const keywords = isPluginDirectory ? [] : packageKeywords(pkg, category);
                        const tags = packageProductTags(pkg, category);
                        const installations = installs(pkg);
                        const hasInstall = installations.length > 0;
                        const marketSkill = pkg.resource && category === 'skills';
                        return (
                          <li
                            key={pkg.packageKey}
                            className={
                              marketSkill
                                ? 'application-row capability-source-card'
                                : 'application-row'
                            }
                          >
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
                                go(href(pkg.packageKey), { state: context(pkg.packageKey) });
                              }}
                            >
                              <span className="application-row-mark" aria-hidden>
                                <PluginMark pkg={pkg} />
                              </span>
                              <span className="application-row-copy">
                                <span className="application-row-title">
                                  <strong>{name}</strong>
                                  <PluginCatalogStatus
                                    state={catalogStatus(installations, pkg.digest)}
                                  />
                                </span>
                                <span className="plugin-card-summary">
                                  {localText(pkg.summary, language) ||
                                    pkg.originalVersion ||
                                    pkg.packageKey}
                                </span>
                                {(tags.length > 0 || keywords.length > 0) && (
                                  <span className="plugin-card-tags">
                                    <ProductTags tags={tags} />
                                    {keywords.length > 0 && (
                                      <GlobalTagList labels={keywords.slice(0, 2)} size="small" />
                                    )}
                                  </span>
                                )}
                              </span>
                            </Link>
                            {marketSkill && (
                              <CapabilitySourceTag
                                source={[copy('技能市场'), pkg.publisher]
                                  .filter(Boolean)
                                  .join(' · ')}
                                to={capabilityHref(
                                  new URLSearchParams(),
                                  { plugin: pkg.packageKey },
                                  '/market/skills'
                                )}
                              />
                            )}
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
                                        go(href(pkg.packageKey, false), {
                                          state: context(pkg.packageKey)
                                        });
                                      }}
                                    >
                                      {copy('查看详情')}
                                    </Button>
                                    <Button type="text" onClick={() => manage(pkg)}>
                                      {copy(isPluginDirectory ? '管理插件' : '管理')}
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
            )
          )}
          {browsing && !management && resultCount > 0 && (
            <p className="plugin-directory-count">
              {copy(isPluginDirectory ? '共 {{count}} 个插件' : '共 {{count}} 项', {
                count: resultCount
              })}
            </p>
          )}
          {browsing &&
            !resultCount &&
            !query.isPending &&
            !query.isError &&
            !resources.isError &&
            !resources.isFetching &&
            (!showLocal ||
              (externalDirectory.catalog.settled &&
                !!external &&
                !externalDirectory.catalog.error)) && (
              <ContentState
                title={copy(
                  search || group || status
                    ? isPluginDirectory
                      ? '没有匹配的插件'
                      : '没有匹配的结果'
                    : '此分类暂无可用内容'
                )}
                actions={
                  search || group || status ? (
                    <Button onClick={clearFilters}>{copy('清除筛选')}</Button>
                  ) : undefined
                }
              />
            )}
        </div>
      )}
      {category === 'mcp' && connectorOpen && (
        <McpRegistrationDialog
          open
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
              capabilityHref(
                params,
                { plugin: pkg.packageKey },
                suppliesCategory(pkg, category) ? base : '/market/plugins'
              )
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
        {(category === 'mcp' ? connected.length : installedCount) > 0 && (
          <div className="plugin-shortcuts">
            <h3>{copy(category === 'mcp' ? '已连接' : '已安装')}</h3>
            <nav
              aria-label={
                category === 'mcp' ? copy('已连接') : copy('已安装{{v0}}', { v0: copy(label) })
              }
            >
              {installedLocal.map((agent) => (
                <SidebarLink
                  key={agent.provider}
                  to={capabilityHref(
                    params,
                    { plugin: null, external: agent.provider, tab: null },
                    base
                  )}
                  aria-current={
                    externalSelected && params.get('external') === agent.provider
                      ? 'page'
                      : undefined
                  }
                >
                  <img
                    className="capability-mark"
                    src={externalAgentIcons[agent.provider]}
                    alt=""
                  />
                  <span>{agent.name}</span>
                </SidebarLink>
              ))}
              {(category === 'mcp' ? connected : inventory).map((row) => (
                <SidebarLink
                  key={row.key}
                  to={inventoryHref(row)}
                  title={copy('来源 {{source}}', { source: row.source })}
                  aria-current={pinned?.key === row.key ? 'page' : undefined}
                >
                  <CapabilityMemberMark category={inventoryCategory!} />
                  <span>{row.name}</span>
                </SidebarLink>
              ))}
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
