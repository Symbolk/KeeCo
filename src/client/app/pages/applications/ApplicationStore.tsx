import { McpQuickInstall } from './McpQuickInstall';
import { InstalledAuthorizationPrompt } from './InstalledAuthorizationPrompt';
import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { ApplicationRowActions } from './ApplicationRowActions';
import { ExternalAgentsCatalog } from './ExternalAgentsCatalog';
import { ApplicationManagement } from './ApplicationManagement';
import { ApplicationDetail } from './ApplicationDetail';
import {
  capabilityMarketPath,
  capabilitySettingsHref,
  capabilityDetailHref
} from './capabilityNavigation';
import { ApplicationMark } from './ApplicationMark';
import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { AppDetail, AppInstallationDetail } from '@keeco/contracts';
import {
  Button,
  ContentState,
  IconButton,
  Popover,
  Select,
  UnifiedSearchInput
} from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  applicationError,
  agentProtocols,
  applicationHref,
  applicationKinds,
  installationLabel
} from './presentation';
import { ApplicationPackageInstall } from './ApplicationPackageInstall';
import { ApplicationContributions } from './ApplicationContributions';
import { capabilitySection, matchesCapabilitySection } from '../../workspace/capabilitySections';
import './ApplicationStore.css';

export function ApplicationStore({
  owner,
  management = false
}: {
  owner: string;
  management?: boolean;
}) {
  useInterfaceLanguage();
  const scope = ['applications', owner];
  const [params] = useSearchParams();
  const location = useLocation();
  const category = capabilitySection(capabilityMarketPath(location.pathname));
  const hrefFor = (values: Record<string, string | null>) =>
    applicationHref(params, values, location.pathname);
  const navigate = useNavigate();
  const section =
    management || params.get('section') === 'installed'
      ? 'installed'
      : params.get('section') === 'contribute'
        ? 'contribute'
        : params.get('section') === 'add'
          ? 'add'
          : 'discover';
  const appId = params.get('app'),
    installationId = params.get('installation');
  const detailOpen = Boolean(appId || installationId);
  const search = params.get('search') ?? '',
    kind = params.get('kind') ?? 'all',
    tag = params.get('tag') ?? '';
  const change = (values: Record<string, string | null>, replace = false) =>
    navigate(hrefFor(values), { replace });
  const catalog = useQuery({
    queryKey: [...scope, 'catalog'],
    queryFn: ({ signal }) => applicationsApi.browse(signal),
    enabled: section === 'discover' && !detailOpen && !params.has('external')
  });
  const installations = useQuery({
    queryKey: [...scope, 'installations'],
    queryFn: ({ signal }) => applicationsApi.installations(signal),
    enabled: !['contribute', 'add'].includes(section) && !params.has('external'),
    refetchInterval: (query) =>
      query.state.data?.some((row) => ['pending', 'uninstalling'].includes(row.observedState))
        ? 5000
        : false
  });
  const installed = (installations.data ?? []).filter((row) => row.desiredState !== 'uninstalled');
  const installedDetails = useQueries({
    queries: (section === 'installed' && !detailOpen && !params.has('external')
      ? installed
      : []
    ).map((row) => ({
      queryKey: [...scope, 'installation', row.id, row.controlRevision, row.observedState],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        applicationsApi.installationDetail(row.id, signal)
    }))
  });
  const detail = useQuery({
    queryKey: [...scope, 'detail', appId],
    queryFn: ({ signal }) => applicationsApi.detail(appId!, signal),
    enabled: Boolean(appId) && !installationId
  });
  const selected = useQuery({
    queryKey: [...scope, 'installation', installationId],
    queryFn: ({ signal }) => applicationsApi.installationDetail(installationId!, signal),
    enabled: Boolean(installationId),
    refetchInterval: (query) =>
      query.state.data &&
      ['pending', 'uninstalling'].includes(query.state.data.installation.observedState)
        ? 5000
        : false
  });
  const current = installationId ? selected : detail;
  const permissionSetup =
    management &&
    installationId &&
    location.state?.permissionSetupFor === installationId &&
    selected.data &&
    !selected.data.version.revokedAt &&
    selected.data.installation.desiredState === 'enabled' &&
    (selected.data.installation.observedState === 'ready' ||
      ['connection-required', 'authorization-required'].includes(
        selected.data.installation.failure?.code ?? ''
      )) &&
    selected.data.version.definition.components.some((component) => component.driver !== 'skill');
  const finishPermissionSetup = (authorize: boolean) => {
    const state = { ...location.state };
    delete state.permissionSetupFor;
    navigate(
      {
        pathname: location.pathname,
        search: location.search,
        hash:
          authorize && selected.data?.installation.observedState === 'ready'
            ? '#application-permissions'
            : ''
      },
      { replace: true, state }
    );
  };
  const managementListHref = hrefFor({ app: null, installation: null, tab: null });
  useEffect(() => {
    if (
      management &&
      installationId &&
      selected.data?.installation.desiredState === 'uninstalled' &&
      selected.data.installation.observedState === 'uninstalled'
    )
      navigate(managementListHref, { replace: true });
  }, [management, installationId, selected.data, managementListHref, navigate]);

  const records: (AppDetail | AppInstallationDetail)[] =
    section === 'installed'
      ? installedDetails.flatMap((query) => (query.data && !query.isError ? [query.data] : []))
      : (catalog.data ?? []);
  const filtered = records.filter(
    ({ app, version }) =>
      matchesCapabilitySection(version.definition, category) &&
      (kind === 'all' || app.kind === kind) &&
      (!tag || version.definition.meta.tags.includes(tag)) &&
      (!search ||
        [
          version.definition.meta.name,
          version.definition.meta.summary,
          ...version.definition.meta.tags,
          ...version.definition.capabilities.map((capability) =>
            capability.kind === 'discovery' ? capability.key : capability.title
          )
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(search.toLocaleLowerCase()))
  );
  const pending =
    section === 'installed'
      ? installations.isPending || installedDetails.some((query) => query.isPending)
      : catalog.isPending;
  const failed =
    section === 'installed'
      ? installations.isError || installedDetails.some((query) => query.isError)
      : catalog.isError;
  const list = useRef<HTMLDivElement>(null);
  const listKey = `${category.key}:${section}:${search}:${kind}:${tag}`;
  const lastOpened = useRef<{
    id: string;
    key: string;
    scroller: Element | null;
    top: number;
  } | null>(null);
  const rememberRow = (id: string) => {
    let scroller: Element | null = list.current?.parentElement ?? null;
    while (
      scroller &&
      !(
        /auto|scroll/.test(getComputedStyle(scroller).overflowY) &&
        scroller.scrollHeight > scroller.clientHeight
      )
    )
      scroller = scroller.parentElement;
    scroller ??= document.scrollingElement;
    lastOpened.current = { id, key: listKey, scroller, top: scroller?.scrollTop ?? 0 };
  };
  useEffect(() => {
    const saved = lastOpened.current;
    if (!saved) return;
    if (detailOpen) {
      if (saved.scroller) saved.scroller.scrollTop = 0;
    } else if (!pending) {
      if (saved.key === listKey) {
        if (saved.scroller) saved.scroller.scrollTop = saved.top;
        list.current
          ?.querySelector<HTMLAnchorElement>(`[data-application="${saved.id}"]`)
          ?.focus({ preventScroll: true });
      }
      lastOpened.current = null;
    }
  }, [detailOpen, pending, listKey]);
  if (category.key === 'agents' && params.has('external'))
    return (
      <ProPageContainer
        className={`application-store${management ? ' capability-settings' : ''}`}
        title={false}
      >
        <ExternalAgentsCatalog search={search} installedOnly={false} management={management} />
      </ProPageContainer>
    );
  return (
    <ProPageContainer
      className={`application-store${management ? ' capability-settings' : ''}`}
      title={false}
    >
      {!detailOpen && (
        <>
          <header className="application-header">
            <div className="application-header-copy">
              <h1>{copy(category.label)}</h1>
              <p className="application-introduction">
                {copy(management ? '管理已安装内容的配置、连接与授权。' : category.description)}
              </p>
            </div>
            <div className="application-header-actions">
              {!['contribute', 'add'].includes(section) && !detailOpen && (
                <>
                  <div className="application-search">
                    <UnifiedSearchInput
                      aria-label={
                        category.key === 'applications'
                          ? copy('搜索应用')
                          : copy('搜索{{v0}}', { v0: copy(category.label) })
                      }
                      placeholder={
                        category.key === 'applications'
                          ? copy('搜索应用或功能')
                          : copy('搜索名称或功能')
                      }
                      value={search}
                      onChange={(value) => change({ search: value || null }, true)}
                      allowClear
                    />
                  </div>

                  <IconButton
                    label={copy('刷新列表')}
                    icon={<RefreshCw size={16} />}
                    onClick={() => {
                      if (category.key === 'agents')
                        window.dispatchEvent(new Event('keeco:external-agents-changed'));
                      void catalog.refetch();
                      void installations.refetch();
                      installedDetails.forEach((query) => void query.refetch());
                    }}
                  />
                  {category.key !== 'agents' && (
                    <Popover
                      trigger="click"
                      placement="bottomRight"
                      content={
                        <section className="application-filters" aria-label={copy('筛选应用')}>
                          <Select
                            className="application-filter"
                            aria-label={copy('应用类型')}
                            value={kind}
                            onChange={(value) => change({ kind: value === 'all' ? null : value })}
                            options={[
                              { value: 'all', label: copy('全部类型') },
                              ...Object.entries(applicationKinds).map(([value, label]) => ({
                                value,
                                label: copy(label)
                              }))
                            ]}
                          />
                          <Select
                            className="application-filter"
                            aria-label={copy('应用标签')}
                            value={tag}
                            onChange={(value) => change({ tag: value || null })}
                            options={[
                              { value: '', label: copy('全部标签') },
                              ...[
                                ...new Set(
                                  records.flatMap((record) => record.version.definition.meta.tags)
                                )
                              ]
                                .sort()
                                .map((value) => ({ value, label: value }))
                            ]}
                          />
                        </section>
                      }
                    >
                      <IconButton label={copy('筛选应用')} icon={<SlidersHorizontal size={16} />} />
                    </Popover>
                  )}
                </>
              )}
              <Button
                className="application-add"
                type="primary"
                onClick={() =>
                  management
                    ? navigate(`/market/${category.key}`)
                    : change({ section: 'add', app: null, installation: null, tab: null })
                }
              >
                {copy(management ? '浏览目录' : '添加')}
              </Button>
            </div>
          </header>
          {!management && (
            <nav className="application-navigation" aria-label={copy('目录视图')}>
              {(
                [
                  { key: 'discover', label: category.key === 'applications' ? '发现应用' : '全部' },
                  {
                    key: 'installed',
                    label: category.key === 'applications' ? '我的应用' : '已安装'
                  },
                  { key: 'contribute', label: '本地包管理' },
                  ...(section === 'add' ? [{ key: 'add', label: '本地安装' }] : [])
                ] as const
              ).map((item) => (
                <Link
                  key={item.key}
                  aria-current={section === item.key ? 'page' : undefined}
                  to={hrefFor({
                    section: item.key === 'discover' ? null : item.key,
                    app: null,
                    installation: null,
                    tab: null
                  })}
                >
                  {copy(item.label)}
                </Link>
              ))}
            </nav>
          )}
        </>
      )}
      {permissionSetup && selected.data && (
        <InstalledAuthorizationPrompt detail={selected.data} onClose={finishPermissionSetup} />
      )}
      {section === 'add' && category.key === 'mcp' && params.get('source') !== 'package' ? (
        <>
          <McpQuickInstall
            scope={scope}
            onInstalled={(detail) =>
              navigate(capabilitySettingsHref('mcp', { installation: detail.installation.id }), {
                state: { permissionSetupFor: detail.installation.id }
              })
            }
          />
          <Button onClick={() => change({ source: 'package' })}>{copy('从安装包导入')}</Button>
        </>
      ) : section === 'add' ? (
        <ApplicationPackageInstall
          scope={scope}
          plugin={category.key === 'plugins'}
          skill={category.key === 'skills'}
          onInstalled={(detail) =>
            navigate(
              capabilitySettingsHref(
                category.key,
                { installation: detail.installation.id },
                `/market/${category.key}?section=installed`
              ),
              { state: { permissionSetupFor: detail.installation.id } }
            )
          }
        />
      ) : section === 'contribute' ? (
        <ApplicationContributions scope={scope} />
      ) : detailOpen ? (
        <>
          <div className="capability-breadcrumb">
            <Button
              aria-label={copy('返回列表')}
              onClick={() => change({ app: null, installation: null, tab: null, external: null })}
            >
              {copy(category.label)}
            </Button>
            <span aria-hidden> / </span>
            <span>{current.data?.version.definition.meta.name ?? copy(category.label)}</span>
          </div>
          {current.isPending ? (
            <ContentState title={copy('读取应用详情')} busy />
          ) : current.isError ? (
            <ContentState
              title={copy('应用详情读取失败')}
              description={applicationError(current.error)}
              tone="error"
              actions={<Button onClick={() => void current.refetch()}>{copy('重试')}</Button>}
            />
          ) : (
            current.data && (
              <>
                {!management && (
                  <ApplicationDetail
                    key={current.data.version.id}
                    detail={current.data}
                    installations={installed.filter((row) => row.appId === current.data.app.id)}
                    statusUnknown={installations.isError || installations.isPending}
                    management={management}
                    onManage={() => {
                      const matches = installed.filter((row) => row.appId === current.data.app.id);
                      const target =
                        installationId ?? (matches.length === 1 ? matches[0]!.id : undefined);
                      navigate(
                        capabilitySettingsHref(
                          category.key,
                          target ? { installation: target } : { app: current.data.app.id },
                          location.pathname + location.search
                        )
                      );
                    }}
                    onDetails={() =>
                      navigate(
                        capabilityDetailHref(
                          category.key,
                          installationId
                            ? { installation: installationId }
                            : { app: current.data.app.id },
                          params.get('returnTo')
                        )
                      )
                    }
                  />
                )}
                {management && (
                  <ApplicationManagement
                    key={installationId ?? appId}
                    detail={current.data}
                    installations={installed.filter((row) => row.appId === current.data.app.id)}
                    installationError={installations.isError}
                    installationsLoading={installations.isPending}
                    onRefresh={() => void installations.refetch()}
                    scope={scope}
                    onDetails={() =>
                      navigate(
                        capabilityDetailHref(
                          category.key,
                          installationId
                            ? { installation: installationId }
                            : { app: current.data.app.id },
                          params.get('returnTo')
                        )
                      )
                    }
                    onInstallation={(row) =>
                      change({ app: null, installation: row.id, tab: 'installation' })
                    }
                    focusPermissions={location.hash === '#application-permissions'}
                    onInstalled={(row) =>
                      navigate(hrefFor({ app: null, installation: row.id, tab: null }), {
                        state: { ...location.state, permissionSetupFor: row.id }
                      })
                    }
                  />
                )}
              </>
            )
          )}
        </>
      ) : (
        <div ref={list}>
          {category.key === 'agents' && (
            <ExternalAgentsCatalog
              search={search}
              installedOnly={section === 'installed'}
              management={management}
            />
          )}
          {pending ? (
            <ContentState title={copy('读取应用列表')} busy />
          ) : (
            <>
              {failed && (
                <ContentState
                  title={copy('部分应用信息读取失败')}
                  description={copy('刷新后可继续查看。')}
                  tone="error"
                  actions={
                    <Button
                      onClick={() => {
                        void catalog.refetch();
                        void installations.refetch();
                        installedDetails.forEach((query) => void query.refetch());
                      }}
                    >
                      {copy('重试')}
                    </Button>
                  }
                />
              )}
              {!filtered.length && !failed && category.key !== 'agents' ? (
                <ContentState
                  title={copy(
                    search || tag || kind !== 'all'
                      ? '没有找到匹配的应用'
                      : section === 'installed'
                        ? '还没有安装应用'
                        : category.key === 'applications'
                          ? '暂无可用应用'
                          : '此分类暂无可用内容'
                  )}
                  actions={
                    <Button
                      onClick={() =>
                        management && !search && !tag && kind === 'all'
                          ? navigate(`/market/${category.key}`)
                          : change({ section: null, search: null, kind: null, tag: null })
                      }
                    >
                      {copy(search || tag || kind !== 'all' ? '清除筛选' : '发现应用')}
                    </Button>
                  }
                />
              ) : (
                <div className="application-catalog-groups">
                  {Object.entries(applicationKinds).map(([groupKind, groupLabel]) => {
                    const group = filtered.filter((record) => record.app.kind === groupKind);
                    if (!group.length) return null;
                    return (
                      <section
                        className="application-catalog-group"
                        key={groupKind}
                        aria-label={copy(groupLabel)}
                      >
                        <h2>{copy(groupLabel)}</h2>
                        <ul className="application-list">
                          {group.map((record) => {
                            const installation =
                              'installation' in record ? record.installation : undefined;
                            const key = installation?.id ?? record.app.id;
                            const mine = installation
                              ? [installation]
                              : installed.filter((row) => row.appId === record.app.id);
                            const href = hrefFor(
                              installation
                                ? {
                                    installation: installation.id,
                                    app: null,
                                    tab: management ? 'installation' : null
                                  }
                                : { app: record.app.id, installation: null, tab: null }
                            );
                            return (
                              <li key={key} className="application-row">
                                <Link
                                  className="application-row-main"
                                  data-application={key}
                                  to={href}
                                  onClick={(event) => {
                                    if (
                                      event.button !== 0 ||
                                      event.metaKey ||
                                      event.ctrlKey ||
                                      event.shiftKey ||
                                      event.altKey
                                    )
                                      return;
                                    rememberRow(key);
                                  }}
                                >
                                  <span className="application-row-mark">
                                    <ApplicationMark
                                      appKey={record.version.definition.key}
                                      driver={
                                        category.driver ??
                                        record.version.definition.components[0]?.driver
                                      }
                                    />
                                  </span>
                                  <span className="application-row-copy">
                                    <span className="application-row-title">
                                      <strong
                                        title={`${record.version.definition.meta.publisher.name} · ${copy(applicationKinds[record.app.kind])}`}
                                      >
                                        {record.version.definition.meta.name}
                                      </strong>
                                      {category.key === 'agents' &&
                                        agentProtocols(record.version.definition).map(
                                          (protocol) => (
                                            <span
                                              className="application-row-protocol"
                                              key={protocol}
                                            >
                                              {protocol}
                                            </span>
                                          )
                                        )}
                                      <span className="application-row-state">
                                        {installations.isError
                                          ? copy('状态未知')
                                          : mine.length === 1
                                            ? installationLabel(mine[0]!)
                                            : mine.length > 1
                                              ? copy('{{v0}} 个安装', { v0: mine.length })
                                              : installations.isPending
                                                ? copy('检查状态')
                                                : null}
                                      </span>
                                    </span>
                                    <span title={record.version.definition.meta.summary}>
                                      {record.version.definition.meta.summary}
                                    </span>
                                    <span title={record.version.definition.meta.publisher.name}>
                                      {record.version.definition.meta.publisher.name} ·{' '}
                                      {copy(applicationKinds[record.app.kind])}
                                    </span>
                                  </span>
                                </Link>
                                <ApplicationRowActions
                                  record={record}
                                  management={management}
                                  installations={mine}
                                  statusUnknown={installations.isError || installations.isPending}
                                  scope={scope}
                                  onDetails={() => {
                                    rememberRow(key);
                                    navigate(
                                      management
                                        ? capabilityDetailHref(
                                            category.key,
                                            installation
                                              ? { installation: installation.id }
                                              : { app: record.app.id },
                                            params.get('returnTo')
                                          )
                                        : href
                                    );
                                  }}
                                  onManage={() => {
                                    rememberRow(key);
                                    navigate(
                                      capabilitySettingsHref(
                                        category.key,
                                        mine.length === 1
                                          ? { installation: mine[0]!.id }
                                          : { app: record.app.id },
                                        management ? (params.get('returnTo') ?? undefined) : href
                                      )
                                    );
                                  }}
                                />
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </ProPageContainer>
  );
}
