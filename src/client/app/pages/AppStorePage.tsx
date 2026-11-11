import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { Button, ContentState, Select, Tabs } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { type AppStoreInstallation, type AppStoreManifest } from '@keeco/contracts';
import { appStoreApi, type AppStoreDetail } from '@keeco/shared/api/appStore';
import { useAuth } from '@keeco/shared/auth';
import feishuLogo from '@keeco/shared/assets/logos/communications/feishu.svg';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bell,
  Bot,
  CalendarDays,
  CheckSquare,
  Database,
  FileText,
  Folder,
  GitBranch,
  Images,
  LayoutGrid,
  Link2,
  MessageSquare,
  Mic,
  Plug,
  SearchX,
  Sparkles,
  Users,
  Workflow,
  type LucideIcon
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import CapabilityAuthorizationPage from '../permissions/CapabilityAuthorizationPage';
import { AppStoreInstallActions } from './AppStoreInstallActions';
import { AppStoreAgendaActions } from '@keeco/plugins/builtin/meeting-agenda/client/AppStoreAgendaActions';
import { AppStoreBrowseFilters, matchesStorePurpose } from './AppStoreBrowseFilters';
import { AppStoreProductCard } from './AppStoreProductCard';
import { AppStoreAgentCards } from './AppStoreAgentCards';
import { useExternalAgents } from '@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents';
import { AppStoreCatalogSections } from './AppStoreCatalogSections';
import { AppStoreDetailOverview } from './AppStoreDetailOverview';
import { AppStoreFeishuPermissions } from '@keeco/plugins/builtin/connections/client/AppStoreFeishuPermissions';
import { AppStoreInstallationInformation } from './AppStoreInstallationInformation';
import { AppStoreUsage } from './AppStoreUsage';
import { AppStoreManagementView } from './AppStoreManagementView';
import { AppStoreOpenActions } from './AppStoreOpenActions';
import {
  installationFilters,
  installationStatus,
  matchesInstallationFilter,
  storeCategories,
  storeCategory,
  storeHref
} from './appStoreNavigation';
import { AppStoreCompositionTags } from './AppStoreCompositionTags';
import { AppStoreAgentApplications } from './AppStoreAgentApplications';
import { AppStoreCompositionDetails } from './AppStoreCompositionDetails';
import { AppStoreNavigation } from './AppStoreNavigationView';
import { AppStoreVersionFacts } from './AppStoreVersionFacts';
import { appStoreStatus } from './appStoreStatus';
import { appStoreBrowseCategory, isProductManagedApplication } from './appStorePresentation';
import './AppStorePage.css';

const domains: Record<string, { label: string; icon: LucideIcon }> = {
  agenda: { label: '日程', icon: CalendarDays },
  meeting: { label: '会议', icon: Mic },
  sessions: { label: '会话与消息', icon: MessageSquare },
  todos: { label: '待办', icon: CheckSquare },
  documents: { label: '文档', icon: FileText },
  files: { label: '文件', icon: Folder },
  data: { label: '数据', icon: Database },
  whiteboard: { label: '白板', icon: LayoutGrid },
  projects: { label: '项目与代码', icon: GitBranch },
  directory: { label: '成员与通讯录', icon: Users },
  notifications: { label: '通知', icon: Bell }
};
const kindIcons: Record<string, LucideIcon> = {
  'system-app': LayoutGrid,
  'os-app': LayoutGrid,
  'external-app': Link2,
  agent: Bot,
  skill: Sparkles,
  workflow: Workflow,
  model: Sparkles,
  plugin: Plug
};
const osIcons: Record<string, LucideIcon> = {
  photos: Images,
  contacts: Users,
  calendar: CalendarDays,
  sms: MessageSquare
};
const operationLabels: Record<string, string> = {
  post: '发送请求',
  'media.pick': '选择照片或视频',
  'photo.save': '保存到相册',
  'contact.pick': '选择联系人号码',
  'calendar.list': '查询日历',
  'calendar.create': '新建日程',
  'sms.compose': '撰写短信',
  'list-calendars': '读取日历列表',
  'read-events': '读取日程',
  'update-event': '修改日程',
  'delete-event': '删除日程',
  sendFeishuMessage: '发送消息',
  updateFeishuCard: '更新卡片',
  decodeFeishuEvent: '接收消息事件',
  orgSnapshotLoader: '读取组织目录',
  snapshot: '读取日程',
  createPersonalEvent: '新建个人日程',
  dismiss: '关闭日程提醒',
  list: '读取列表',
  create: '新建',
  read: '读取',
  get: '读取',
  update: '更新',
  createDraft: '新建草稿',
  submit: '提交消息',
  open: '打开',
  inspect: '读取内容',
  render: '预览',
  export: '导出',
  'create-folder': '新建文件夹',
  'create-file': '新建文件',
  copy: '复制',
  move: '移动',
  rename: '重命名',
  delete: '删除',
  remove: '移除',
  archive: '归档',
  restore: '恢复',
  'files.read': '读取项目文件',
  'files.write': '修改项目文件',
  execute: '执行项目程序',
  git: '项目版本管理',
  'data.addText': '保存资料文本',
  'data.import.records': '导入结构化记录',
  'data.methods.search': '查找已保存方法',
  'data.methods.read': '读取已保存方法',
  'data.directory.sync': '同步项目资料',
  'data.collection.create': '创建数据集合',
  'data.collection.list': '查看数据集合',
  'data.build.status': '查看构建状态',
  'data.build.verify': '验证数据构建',
  'data.build.freeze': '冻结数据构建',
  'data.build.abort': '废弃数据构建',
  'data.workspace.export': '导出数据版本',
  'data.workspace.export.release': '释放导出保留',
  'data.workspace.restore': '恢复数据版本',
  'data.index.status': '查看文档索引',
  'data.index.remove': '删除文档索引',
  'data.index': '建立文档索引',
  'data.search.semantic': '语义检索',
  'data.status': '查看已接入资料',
  'data.remove': '移除已接入资料',
  'data.ingest': '接入资料',
  'data.query': '分析资料',
  'data.sql': '查询表格',
  'data.sources': '查找资料',
  'data.read': '读取原文',
  'data.search': '检索资料',
  'data.table.describe': '查看表格结构',
  'data.table.rows': '读取表格记录',
  'data.graph.schema': '查看关系类型',
  'data.graph.entities': '查找实体',
  'data.graph.traverse': '查询关系',
  'data.graph.replace': '保存来源关系',
  'data.graph.forget': '撤回来源关系',
  'data.workspace.prepare': '准备数据版本',
  'data.workspace.publish': '发布数据版本',
  'data.workspace.history': '查看数据历史',
  'data.workspace.rollback': '回滚数据版本',
  'data.workspace.protect': '设置版本保护',
  'data.workspace.retention': '设置历史保留',
  'data.workspace.collect': '清理数据历史',
  'data.read.begin': '固定读取版本',
  'data.read.close': '结束版本读取',
  markRead: '标为已读',
  searchPeople: '搜索成员',
  searchTeams: '搜索团队'
};
const hostLabels = { desktop: '桌面', web: 'Web', mobile: '手机与平板' };
const copy = (value: string) => interfaceCopy(value);
export default function AppStorePage() {
  useInterfaceLanguage();
  const { user } = useAuth();
  const location = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  if (location.pathname === '/market/templates' || params.get('section') === 'templates') {
    return (
      <ProPageContainer className="app-store-page" scrollable>
        {!params.get('id') && (
          <Button
            type="text"
            icon={<ArrowLeft size={16} />}
            onClick={() =>
              navigate(
                storeHref(
                  params,
                  params.get('panel') === 'brands'
                    ? { panel: null, section: 'templates' }
                    : { section: null, id: null, panel: null }
                )
              )
            }
          >
            {copy(
              params.get('panel') === 'brands'
                ? '返回模板'
                : params.get('item')
                  ? '返回应用详情'
                  : '返回应用商店'
            )}
          </Button>
        )}
        {!params.get('id') && (
          <header className="app-store-heading">
            <h1>{copy(params.get('panel') === 'brands' ? '品牌' : '模板')}</h1>
          </header>
        )}
        <PluginSurface slot="market.section" id="templates" />
      </ProPageContainer>
    );
  }
  if (params.get('agentProvider') && params.get('manage') !== 'store')
    return <AppStoreAgentApplications />;
  return (
    <AppStoreCatalog
      key={
        user?.kind === 'local-owner' ? `local-owner:${user.ownerId}` : `account:${user?.accountId}`
      }
    />
  );
}

function AppStoreCatalog() {
  const { user, status: authStatus } = useAuth();
  const owner =
    user?.kind === 'local-owner'
      ? `local-owner:${user.ownerId ?? ''}`
      : `account:${user?.accountId ?? ''}`;
  const queryScope = ['app-store', owner];
  const enabled =
    authStatus === 'authenticated' &&
    Boolean(user?.kind === 'local-owner' ? user.ownerId : user?.accountId);
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const queryClient = useQueryClient();
  const category = storeCategory(location.pathname, params);
  const search = params.get('search') ?? '';
  const detailId = params.get('item');
  const selectedInstallationId = params.get('installation');
  const managing = params.get('manage') === 'store';
  const requestedStatus =
    params.get('status') ?? (params.get('view') === 'installed' ? 'installed' : 'all');
  const status =
    category === 'builtin-app' ||
    !installationFilters.some((entry) => entry.value === requestedStatus)
      ? 'all'
      : requestedStatus;
  const view =
    params.get('section') === 'installed' || (status !== 'all' && status !== 'uninstalled')
      ? 'installed'
      : 'browse';
  const purpose = params.get('section') === 'agent-apps' ? 'agent' : params.get('purpose');
  const showHostApps =
    (category === 'all' || category === 'external-app') && (!purpose || purpose === 'agent');
  const agentCatalog = useExternalAgents(enabled && showHostApps && !detailId && !managing);
  const hostApps = (agentCatalog.error ? [] : (agentCatalog.data?.agents ?? [])).filter(
    (agent) =>
      (view !== 'installed' || agent.installed) &&
      (!search ||
        [agent.name, ...agent.aliases]
          .join(' ')
          .toLocaleLowerCase()
          .includes(search.toLocaleLowerCase())) &&
      (status === 'all' || status === 'installed'
        ? true
        : status === 'uninstalled'
          ? !agent.installed
          : status === 'disabled'
            ? agent.state === 'disabled'
            : false)
  );
  const hostProducts =
    showHostApps && hostApps.length > 0 ? (
      <AppStoreAgentCards key={owner} agents={hostApps} catalog={agentCatalog} params={params} />
    ) : null;
  const [settledSearch, setSettledSearch] = useState(search);
  const listRef = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const lastOpened = useRef<string | null>(null);
  const unknownHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledSearch(search), 200);
    return () => window.clearTimeout(timer);
  }, [search]);
  const catalog = useInfiniteQuery({
    queryKey: [...queryScope, 'items', category, settledSearch],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) => {
      // Desktop prepares its local owner's catalog at startup. Web learns the
      // account only after authentication and uses the same-origin write route.
      if (user?.kind !== 'local-owner') {
        await queryClient.ensureQueryData({
          queryKey: [...queryScope, 'native-catalog-ready'],
          queryFn: async () => {
            await appStoreApi.initialize();
            return true;
          },
          retry: false
        });
        signal.throwIfAborted();
      }
      return appStoreApi.browse(settledSearch, category === 'all' ? undefined : category, signal, {
        after: pageParam
      });
    },
    getNextPageParam: (page) => (page.length === 100 ? page.at(-1)?.item.id : undefined),
    enabled: enabled && view === 'browse',
    retry: false
  });
  const installations = useQuery({
    queryKey: [...queryScope, 'installations'],
    queryFn: ({ signal }) => appStoreApi.installations(signal),
    enabled,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.some((entry) =>
        ['pending', 'uninstalling'].includes(entry.realizationState)
      )
        ? 500
        : false
  });
  const detail = useQuery({
    queryKey: [...queryScope, 'detail', detailId],
    queryFn: ({ signal }) => appStoreApi.detail(detailId!, signal),
    enabled: enabled && Boolean(detailId),
    retry: false
  });
  useEffect(() => {
    if (detail.error) unknownHeading.current?.focus();
  }, [detail.error]);
  const allItems = [
    ...new Map((catalog.data?.pages.flat() ?? []).map((entry) => [entry.item.id, entry])).values()
  ];
  const activeInstallations = (installations.data ?? []).filter(
    (entry) => entry.realizationState !== 'uninstalled'
  );
  const installedItemIds = [...new Set(activeInstallations.map((entry) => entry.itemId))];
  const installedMetadata = useQueries({
    queries: installedItemIds.map((id) => ({
      queryKey: [...queryScope, 'detail', id],
      queryFn: ({ signal }: { signal: AbortSignal }) => appStoreApi.detail(id, signal),
      enabled: enabled && view === 'installed',
      retry: false
    }))
  });
  const installedRows = activeInstallations
    .map((installation) => ({
      installation,
      metadata: installedMetadata[installedItemIds.indexOf(installation.itemId)]!
    }))
    .filter(({ metadata }) => {
      const entry = metadata.error ? undefined : metadata.data;
      if (!entry) return true;
      if (entry.catalogListed === false) return false;
      const text = [
        entry.item.name,
        entry.item.summary,
        ...entry.version.manifest.capabilities.flatMap((capability) => [
          capability.name,
          ...capability.operations
        ])
      ]
        .join(' ')
        .toLocaleLowerCase();
      return (
        (category === 'all' || appStoreBrowseCategory(entry) === category) &&
        (!settledSearch || text.includes(settledSearch.toLocaleLowerCase()))
      );
    })
    .filter(({ installation }) => matchesInstallationFilter([installation], status));
  const visible = allItems
    .filter((entry) => matchesStorePurpose(entry, purpose))
    .filter(
      (entry) =>
        (category === 'all' || appStoreBrowseCategory(entry) === category) &&
        (status === 'all' ||
          (!isProductManagedApplication(entry) &&
            matchesInstallationFilter(
              activeInstallations.filter((record) => record.itemId === entry.item.id),
              status
            )))
    )
    .sort((left, right) => {
      const order = Object.keys(domains);
      return (
        (order.indexOf(left.version.manifest.capabilities[0]?.systemApp ?? '') + 1 || 100) -
        (order.indexOf(right.version.manifest.capabilities[0]?.systemApp ?? '') + 1 || 100)
      );
    });
  const listKey = `${category}/${view}/${search}/${status}/${params.get('purpose') ?? ''}`;
  const listPending = view === 'browse' ? catalog.isPending : installations.isPending;
  const restoredList = useRef<string | null>(null);
  const scrollContainer = () => {
    let element: HTMLElement | null = listRef.current;
    while (element) {
      if (/(auto|scroll)/.test(getComputedStyle(element).overflowY)) return element;
      element = element.parentElement;
    }
    return document.scrollingElement;
  };
  useEffect(() => {
    if (detailId || managing) {
      restoredList.current = null;
      return;
    }
    if (!listRef.current || restoredList.current === listKey || listPending) return;
    restoredList.current = listKey;
    const scroller = scrollContainer();
    if (scroller) scroller.scrollTop = positions.current.get(listKey) ?? 0;
    if (lastOpened.current) {
      const row = listRef.current.querySelector<HTMLAnchorElement>(
        `[data-store-item="${lastOpened.current}"]`
      );
      row?.focus({ preventScroll: true });
    }
  }, [detailId, managing, listKey, listPending]);
  const change = (values: Record<string, string | null>, replace = false) =>
    navigate(
      storeHref(params, {
        category,
        view: null,
        status: status === 'all' ? null : status,
        ...values
      }),
      { replace }
    );
  const showInstallation = (installation: AppStoreInstallation) => {
    queryClient.setQueryData<AppStoreInstallation[]>([...queryScope, 'installations'], (records) =>
      records?.some((record) => record.id === installation.id)
        ? records.map((record) => (record.id === installation.id ? installation : record))
        : [...(records ?? []), installation]
    );
    if (listRef.current) {
      positions.current.set(listKey, scrollContainer()?.scrollTop ?? 0);
      lastOpened.current = view === 'installed' ? installation.id : installation.itemId;
    }
    change({ item: installation.itemId, installation: installation.id, tab: 'installations' });
  };
  const retry = () => {
    void catalog.refetch();
    void installations.refetch();
  };
  if (managing)
    return (
      <ProPageContainer className="app-store-page" scrollable>
        <AppStoreManagementView key={owner} params={params} queryScope={queryScope} />
      </ProPageContainer>
    );
  return (
    <ProPageContainer className="app-store-page" scrollable>
      {detailId ? (
        <>
          <Button
            icon={<ArrowLeft size={16} />}
            onClick={() => change({ item: null, installation: null, tab: null })}
          >
            {copy('返回')}
          </Button>
          {detail.isPending ? (
            <ContentState title={copy('读取中')} busy />
          ) : detail.error &&
            !detail.data &&
            view === 'installed' &&
            activeInstallations.some((entry) => entry.itemId === detailId) ? (
            <article className="app-store-detail">
              <header className="app-store-detail-heading">
                <div>
                  <h1 ref={unknownHeading} tabIndex={-1}>
                    {copy('安装信息')}
                  </h1>
                </div>
              </header>
              <ContentState
                title={copy('目录信息无法读取')}
                description={detail.error.message}
                tone="error"
                actions={
                  <Button onClick={() => void detail.refetch()}>{copy('重试目录读取')}</Button>
                }
              />
              <AppStoreInstallationInformation
                queryScope={queryScope}
                installations={activeInstallations.filter(
                  (entry) =>
                    entry.itemId === detailId &&
                    (!selectedInstallationId || entry.id === selectedInstallationId)
                )}
              />
            </article>
          ) : detail.error && !detail.data ? (
            <ContentState
              title={copy('应用读取失败')}
              description={detail.error.message}
              tone="error"
              actions={<Button onClick={() => void detail.refetch()}>{copy('重试')}</Button>}
            />
          ) : detail.data ? (
            <StoreDetail
              key={`${owner}:${detail.data.item.id}`}
              detail={detail.data}
              catalogUnavailable={!!detail.error}
              installations={(installations.data ?? []).filter(
                (entry) => entry.itemId === detailId
              )}
              selectedInstallationId={selectedInstallationId}
              onSelectInstallation={(id) => change({ installation: id })}
              onInstalled={showInstallation}
              activeTab={
                ['overview', 'permissions', 'composition', 'installations'].includes(
                  params.get('tab') ?? ''
                )
                  ? params.get('tab')!
                  : 'overview'
              }
              onTabChange={(tab) => change({ tab }, true)}
              installationError={installations.error?.message}
              installationsLoading={installations.isPending}
              queryScope={queryScope}
              onRetryInstallations={() => void installations.refetch()}
            />
          ) : null}
          {detail.data && detail.error && (
            <ContentState
              title={copy('应用读取失败')}
              description={detail.error.message}
              tone="error"
              actions={
                <Button onClick={() => void detail.refetch()}>{copy('重试目录读取')}</Button>
              }
            />
          )}
        </>
      ) : (
        <>
          <header className="app-store-heading">
            <div>
              <h1>{copy('应用商店')}</h1>
            </div>
          </header>
          <AppStoreNavigation
            params={params}
            active={view === 'installed' ? 'installed' : 'discover'}
          />
          <div className="app-store-toolbar">
            <UnifiedSearchInput
              value={search}
              maxLength={200}
              placeholder={copy('搜索应用')}
              onChange={(value) => change({ search: value || null }, true)}
            />
            <Select
              aria-label={copy('应用来源')}
              value={category}
              onChange={(value) => change({ category: value, item: null, status: null })}
              options={[
                { value: 'all', label: copy('全部来源') },
                ...storeCategories.map((entry) => ({ value: entry.key, label: copy(entry.label) }))
              ]}
            />
            {category !== 'builtin-app' && (
              <Select
                aria-label={copy('安装状态')}
                value={status}
                onChange={(value) => change({ status: value })}
                options={installationFilters
                  .filter((entry) => view !== 'installed' || entry.value !== 'uninstalled')
                  .map((entry) => ({
                    ...entry,
                    label: copy(entry.label)
                  }))}
              />
            )}
          </div>
          {view === 'browse' && <AppStoreBrowseFilters params={params} />}
          {installations.error && (
            <ContentState
              title={copy('安装信息读取失败')}
              tone="error"
              description={installations.error.message}
              actions={<Button onClick={() => void installations.refetch()}>{copy('重试')}</Button>}
            />
          )}
          <div
            ref={listRef}
            className="app-store-list"
            aria-label={copy('应用列表')}
            aria-busy={view === 'installed' ? installations.isFetching : catalog.isFetching}
            onScroll={(event) => positions.current.set(listKey, event.currentTarget.scrollTop)}
          >
            {!enabled && authStatus !== 'loading' ? (
              <ContentState title={copy('无法读取当前身份')} />
            ) : (view === 'browse' && catalog.isPending) ||
              settledSearch !== search ||
              (installations.isPending && (view === 'installed' || status !== 'all')) ? (
              <ContentState title={copy('读取中')} busy />
            ) : view === 'browse' && catalog.error && !catalog.data ? (
              <ContentState
                title={copy('应用目录读取失败')}
                description={catalog.error.message}
                tone="error"
                actions={<Button onClick={retry}>{copy('重试')}</Button>}
              />
            ) : installations.error && (view === 'installed' || status !== 'all') ? null : view ===
                'installed' && installedRows.length ? (
              <div className="app-store-product-grid">
                {installedRows.map(({ installation, metadata }) => {
                  const entry = metadata.error ? undefined : metadata.data;
                  const status = entry ? appStoreStatus(entry, [installation], false, false) : null;
                  const href = storeHref(params, {
                    category,
                    item: installation.itemId,
                    installation: installation.id
                  });
                  return (
                    <AppStoreProductCard
                      key={installation.id}
                      name={
                        entry?.item.name ??
                        copy(metadata.isPending ? '读取应用信息' : '目录信息无法读取')
                      }
                      summary={entry?.version.manifest.presentation?.summary || entry?.item.summary}
                      icon={
                        entry ? (
                          <StoreIcon detail={entry} />
                        ) : (
                          <span className="app-store-icon" aria-hidden>
                            <LayoutGrid size={24} />
                          </span>
                        )
                      }
                      href={href}
                      itemKey={installation.id}
                      metadata={entry?.item.publisherName}
                      tags={entry && <AppStoreCompositionTags detail={entry} />}
                      status={copy(status ?? installationStatus(installation))}
                      onOpen={() => {
                        positions.current.set(listKey, scrollContainer()?.scrollTop ?? 0);
                        lastOpened.current = installation.id;
                      }}
                      actions={
                        <>
                          {entry && (
                            <AppStoreOpenActions
                              compact
                              installationId={installation.id}
                              itemName={entry.item.name}
                              queryScope={queryScope}
                              unavailable={!!installations.error || !!metadata.error}
                            />
                          )}
                          <Link className="app-store-card-action-link" to={href}>
                            {copy('管理')}
                          </Link>
                        </>
                      }
                    />
                  );
                })}
                {hostProducts}
              </div>
            ) : (view === 'installed' ? !installedRows.length : !visible.length) &&
              !hostApps.length &&
              !agentCatalog.loading ? (
              <ContentState
                title={copy(
                  search || status !== 'all' || purpose
                    ? '没有匹配的应用'
                    : view === 'installed'
                      ? '尚无安装记录'
                      : '暂无已发布应用'
                )}
                actions={
                  search || status !== 'all' || purpose ? (
                    <Button
                      icon={<SearchX size={16} />}
                      onClick={() =>
                        change({
                          search: null,
                          status: null,
                          publisher: null,
                          purpose: null,
                          section: null
                        })
                      }
                    >
                      {copy('清除筛选')}
                    </Button>
                  ) : null
                }
              />
            ) : (
              <AppStoreCatalogSections
                items={visible}
                renderItem={(entry) => {
                  const records = (installations.data ?? []).filter(
                    (record) => record.itemId === entry.item.id
                  );
                  const summary =
                    entry.version.manifest.presentation?.summary || entry.item.summary;
                  const status = appStoreStatus(
                    entry,
                    records,
                    installations.isPending,
                    !!installations.error
                  );
                  const href = storeHref(params, { category, item: entry.item.id });
                  const active = records.filter(
                    (record) => record.realizationState !== 'uninstalled'
                  );
                  return (
                    <AppStoreProductCard
                      key={entry.item.id}
                      name={entry.item.name}
                      summary={summary}
                      icon={<StoreIcon detail={entry} />}
                      href={href}
                      itemKey={entry.item.id}
                      metadata={entry.item.publisherName}
                      tags={<AppStoreCompositionTags detail={entry} />}
                      status={
                        status
                          ? copy(status)
                          : entry.installAvailable === false && !active.length
                            ? copy('当前设备不可用')
                            : null
                      }
                      onOpen={() => {
                        positions.current.set(listKey, scrollContainer()?.scrollTop ?? 0);
                        lastOpened.current = entry.item.id;
                      }}
                      actions={
                        <>
                          {active.length === 1 && (
                            <AppStoreOpenActions
                              compact
                              installationId={active[0]!.id}
                              itemName={entry.item.name}
                              queryScope={queryScope}
                              unavailable={
                                installations.isPending ||
                                !!installations.error ||
                                catalog.isFetching ||
                                !!catalog.error
                              }
                            />
                          )}
                          {!isProductManagedApplication(entry) &&
                          !active.length &&
                          entry.installAvailable !== false ? (
                            <AppStoreInstallActions
                              detail={entry}
                              installations={records}
                              queryScope={queryScope}
                              onInstalled={showInstallation}
                              compact
                              unavailable={
                                installations.isPending ||
                                !!installations.error ||
                                catalog.isFetching ||
                                !!catalog.error
                              }
                            />
                          ) : (
                            <Link className="app-store-card-action-link" to={href}>
                              {copy('详情')}
                            </Link>
                          )}
                        </>
                      }
                    />
                  );
                }}
              >
                {hostProducts}
              </AppStoreCatalogSections>
            )}
            {view === 'browse' &&
              !catalog.data &&
              (catalog.isPending || catalog.error) &&
              hostProducts && <div className="app-store-product-grid">{hostProducts}</div>}
            {showHostApps && agentCatalog.loading && (
              <ContentState title={copy('正在读取本机应用')} busy />
            )}
            {showHostApps && agentCatalog.error && (
              <ContentState
                tone="error"
                title={copy('部分应用暂时无法读取')}
                description={agentCatalog.error}
                actions={
                  <Button onClick={() => void agentCatalog.refresh()}>{copy('重试')}</Button>
                }
              />
            )}
          </div>
          {view === 'browse' && catalog.data && catalog.error && (
            <div role="alert">
              <p>{catalog.error.message}</p>
              {!catalog.isFetchNextPageError && (
                <Button onClick={() => void catalog.refetch()}>{copy('重试读取')}</Button>
              )}
            </div>
          )}
          {view === 'browse' && catalog.hasNextPage && (
            <div className="app-store-pagination">
              <Button
                loading={catalog.isFetchingNextPage}
                onClick={() => void catalog.fetchNextPage()}
              >
                {copy(catalog.isFetchNextPageError ? '重试加载' : '加载更多')}
              </Button>
            </div>
          )}
        </>
      )}
    </ProPageContainer>
  );
}

function StoreIcon({ detail }: { detail: AppStoreDetail }) {
  const domain = detail.version.manifest.capabilities.find(
    (capability) => capability.role === 'native'
  )?.systemApp;
  const Icon =
    detail.item.kind === 'os-app'
      ? (osIcons[detail.version.manifest.capabilities[0]?.key ?? ''] ?? LayoutGrid)
      : isProductManagedApplication(detail) && domain
        ? (domains[domain]?.icon ?? LayoutGrid)
        : kindIcons[detail.item.kind]!;
  return (
    <span className="app-store-icon" aria-hidden>
      {detail.brandKey === 'feishu' ? (
        <img src={feishuLogo} alt="" />
      ) : (
        <Icon size={24} strokeWidth={1.75} />
      )}
    </span>
  );
}

function StoreDetail({
  detail,
  catalogUnavailable,
  installations: allInstallations,
  selectedInstallationId,
  onSelectInstallation,
  onInstalled,
  activeTab,
  onTabChange,
  installationError,
  installationsLoading,
  onRetryInstallations,
  queryScope
}: {
  detail: AppStoreDetail;
  catalogUnavailable: boolean;
  installations: AppStoreInstallation[];
  selectedInstallationId: string | null;
  onSelectInstallation: (id: string) => void;
  onInstalled: (installation: AppStoreInstallation) => void;
  activeTab: string;
  onTabChange: (tab: string) => void;
  installationError?: string;
  installationsLoading: boolean;
  onRetryInstallations: () => void;
  queryScope: string[];
}) {
  const { item, version } = detail;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const installations = selectedInstallationId
    ? allInstallations.filter((entry) => entry.id === selectedInstallationId)
    : allInstallations;
  const missingSelection =
    !!selectedInstallationId && !installationsLoading && !installations.length;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [item.id]);
  const capabilities = version.manifest.capabilities;
  const presentation = version.manifest.presentation;
  const documentApplication =
    isProductManagedApplication(detail) &&
    capabilities.some((entry) => entry.systemApp === 'documents' && entry.role === 'native');
  const groups = [...new Set(capabilities.map((entry) => entry.systemApp))];
  const managedDomain = groups.find((group) => !!(group && domains[group]));
  const status = appStoreStatus(detail, installations, installationsLoading, !!installationError);
  return (
    <article className="app-store-detail">
      <header className="app-store-detail-heading">
        <StoreIcon detail={detail} />
        <div className="app-store-detail-title">
          <h1 ref={heading} tabIndex={-1}>
            {item.name}
          </h1>
          <AppStoreCompositionTags detail={detail} />
          {(presentation?.summary || item.summary) && (
            <p className="app-store-summary">{presentation?.summary || item.summary}</p>
          )}
        </div>
        <div
          className={`app-store-detail-actions${documentApplication ? ' app-store-document-actions' : ''}`}
        >
          {isProductManagedApplication(detail) &&
            capabilities.some(
              (entry) => entry.systemApp === 'documents' && entry.role === 'native'
            ) && (
              <Button
                variant="outlined"
                onClick={() => navigate(storeHref(params, { section: 'templates', id: null }))}
              >
                {copy('模板')}
              </Button>
            )}
          {status &&
            (!isProductManagedApplication(detail) || installationsLoading || installationError) && (
              <span className="app-store-detail-status" role="status">
                {copy(status)}
              </span>
            )}
          {isProductManagedApplication(detail) && managedDomain ? (
            <AppStoreAgendaActions
              key={item.id}
              detail={detail}
              installation={installations[0]}
              queryScope={queryScope}
              unavailable={
                catalogUnavailable ||
                installationsLoading ||
                !!installationError ||
                missingSelection
              }
              readError={installationError}
            />
          ) : isProductManagedApplication(detail) ? (
            <p className="app-store-notice" role="status">
              {copy('此应用暂不可用。')}
            </p>
          ) : (
            <>
              {installations.length === 1 && (
                <AppStoreOpenActions
                  key={installations[0]!.id}
                  installationId={installations[0]!.id}
                  itemName={item.name}
                  queryScope={queryScope}
                  unavailable={
                    catalogUnavailable ||
                    installationsLoading ||
                    !!installationError ||
                    missingSelection
                  }
                />
              )}
              <AppStoreInstallActions
                detail={detail}
                installations={installations}
                queryScope={queryScope}
                unavailable={
                  catalogUnavailable ||
                  installationsLoading ||
                  !!installationError ||
                  missingSelection
                }
                onInstalled={onInstalled}
              />
            </>
          )}
        </div>
      </header>
      {!isProductManagedApplication(detail) && allInstallations.length > 1 && (
        <div className="app-store-instance-picker">
          <Select
            aria-label={copy('安装实例')}
            placeholder={copy('选择安装实例')}
            value={selectedInstallationId ?? undefined}
            onChange={onSelectInstallation}
            options={allInstallations.map((entry) => ({
              value: entry.id,
              label: `${copy(entry.owner.kind === 'enterprise' ? '企业提供' : entry.owner.kind === 'local-owner' ? '本机安装' : '个人安装')} · ${entry.id}`
            }))}
          />
        </div>
      )}
      {missingSelection && <ContentState title={copy('此安装记录不可用')} />}
      <Tabs
        activeKey={activeTab}
        onChange={onTabChange}
        items={[
          {
            key: 'overview',
            label: copy('功能介绍'),
            children: (
              <div className="app-store-detail-layout">
                <AppStoreDetailOverview
                  key={version.id}
                  manifest={version.manifest}
                  versionLabel={version.label}
                  capabilities={
                    documentApplication ? null : (
                      <div className="app-store-capabilities">
                        {groups.map((domain) => (
                          <section
                            key={domain ?? 'external'}
                            aria-label={copy(
                              domain ? (domains[domain]?.label ?? domain) : '外部特有'
                            )}
                          >
                            {capabilities
                              .filter((capability) => capability.systemApp === domain)
                              .map((capability) => (
                                <CapabilityRow
                                  key={capability.key}
                                  capability={capability}
                                  appName={item.name}
                                  note={
                                    presentation?.capabilityNotes?.find(
                                      (note) => note.capabilityKey === capability.key
                                    )?.text
                                  }
                                />
                              ))}
                          </section>
                        ))}
                        {!capabilities.length && <ContentState title={copy('此版本未声明能力')} />}
                      </div>
                    )
                  }
                />
                {activeTab === 'overview' && <AppStoreVersionFacts detail={detail} />}
              </div>
            )
          },
          {
            key: 'composition',
            label: copy('组成与依赖'),
            children: <AppStoreCompositionDetails manifest={version.manifest} />
          },
          {
            key: 'permissions',
            label: copy('权限声明'),
            children:
              detail.brandKey === 'feishu' ? (
                installationsLoading ? (
                  <ContentState title={copy('读取安装信息')} busy />
                ) : installationError ? (
                  <ContentState
                    title={copy('安装信息读取失败')}
                    tone="error"
                    actions={<Button onClick={onRetryInstallations}>{copy('重试')}</Button>}
                  />
                ) : installations.length === 1 ? (
                  <AppStoreFeishuPermissions
                    key={installations[0]!.id}
                    installation={installations[0]!}
                    queryScope={queryScope}
                    onConfigure={() => onTabChange('installations')}
                  />
                ) : (
                  <ContentState
                    title={copy(
                      installations.length ? '请选择安装后检查平台权限' : '安装飞书后可检查平台权限'
                    )}
                  />
                )
              ) : managedDomain && isProductManagedApplication(detail) ? (
                <>
                  {documentApplication &&
                    presentation?.capabilityNotes?.map((note) => (
                      <p className="app-store-capability-note" key={note.capabilityKey}>
                        {note.text}
                      </p>
                    ))}
                  <CapabilityAuthorizationPage key={item.id} embedded applicationId={item.id} />
                </>
              ) : (
                <section className="app-store-section">
                  {version.manifest.permissions.length ? (
                    <ul>
                      {version.manifest.permissions.map((permission) => (
                        <li key={permission}>{permission}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>{copy('未提供权限声明，授权要求未知。')}</p>
                  )}
                </section>
              )
          },
          {
            key: 'installations',
            label: copy(isProductManagedApplication(detail) ? '应用信息' : '安装信息'),
            children: (
              <section className="app-store-section">
                <dl className="app-store-facts">
                  <div>
                    <dt>{copy('类别')}</dt>
                    <dd>
                      {copy(
                        detail.application
                          ? {
                              builtin: '内置应用',
                              os: '系统应用',
                              external: '外部应用',
                              standalone: '独立应用'
                            }[detail.application.position]
                          : (storeCategories.find(
                              (entry) => entry.key === appStoreBrowseCategory(detail)
                            )?.label ?? '独立应用')
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>{copy('发布者')}</dt>
                    <dd>{item.publisherName}</dd>
                  </div>
                  <div>
                    <dt>{copy('目录版本')}</dt>
                    <dd>{version.label}</dd>
                  </div>
                  <div>
                    <dt>{copy('支持平台')}</dt>
                    <dd>
                      {version.manifest.hosts.map((host) => copy(hostLabels[host])).join('、')}
                    </dd>
                  </div>
                </dl>
                {isProductManagedApplication(detail) ? (
                  installationsLoading ? (
                    <ContentState title={copy('读取使用记录')} busy />
                  ) : installations.length === 1 ? (
                    <AppStoreUsage
                      installationId={installations[0]!.id}
                      queryScope={queryScope}
                      version={version}
                      unavailable={catalogUnavailable || !!installationError}
                    />
                  ) : (
                    <ContentState
                      title={copy('使用记录暂不可用')}
                      description={installationError}
                      actions={<Button onClick={onRetryInstallations}>{copy('刷新')}</Button>}
                    />
                  )
                ) : installationsLoading ? (
                  <ContentState title={copy('读取安装信息')} busy />
                ) : !installations.length && installationError ? (
                  <ContentState
                    title={copy('安装信息读取失败')}
                    description={installationError}
                    tone="error"
                    actions={<Button onClick={onRetryInstallations}>{copy('重试')}</Button>}
                  />
                ) : !installations.length ? (
                  <ContentState title={copy('尚无安装记录')} />
                ) : (
                  <AppStoreInstallationInformation
                    installations={installations}
                    queryScope={queryScope}
                    version={version}
                    unavailable={catalogUnavailable || !!installationError}
                  />
                )}
                {installations.length > 0 && installationError && (
                  <ContentState
                    title={copy('安装信息读取失败')}
                    description={installationError}
                    tone="error"
                    actions={<Button onClick={onRetryInstallations}>{copy('重试')}</Button>}
                  />
                )}
              </section>
            )
          }
        ]}
      />
    </article>
  );
}

function CapabilityRow({
  capability,
  note,
  appName
}: {
  capability: AppStoreManifest['capabilities'][number];
  note?: string;
  appName: string;
}) {
  const operations = [
    ...new Set(
      capability.operations.map((operation) => copy(operationLabels[operation] ?? operation))
    )
  ];
  return (
    <div className="app-store-capability-row">
      {(capability.name !== appName || !operations.length) && <strong>{capability.name}</strong>}
      {operations.length > 0 &&
        !(
          capability.name !== appName &&
          operations.length === 1 &&
          operations[0] === capability.name
        ) && (
          <ul className="app-store-operation-list">
            {operations.map((operation) => (
              <li key={operation}>{operation}</li>
            ))}
          </ul>
        )}
      {note && <p className="app-store-capability-note">{note}</p>}
    </div>
  );
}
