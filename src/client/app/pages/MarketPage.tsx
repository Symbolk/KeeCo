import { catalogCategories } from '@keeco/shared/catalogPresentation';
import { i18n } from '@keeco/shared/i18n';
import { RuntimePluginManagement } from '../plugins/RuntimePluginManagement';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { HostFeatureBoundary } from '@keeco/shared/host/HostFeatureBoundary';
import { useHostFeature } from '@keeco/shared/host/useHostFeature';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { assetSearchText } from '@keeco/contracts';
import { ExternalAgentManager } from '../permissions/ExternalAgentManager';
import { readHostBridge } from '../../shared/host/hostBridge';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { MarketDetailBack, marketDetailOrigin } from './MarketDetailBack';
import { useCatalogBrowseState } from './useCatalogBrowseState';
import { Button, Card, Flex, Skeleton, Spin } from '@keeco/components/basic';
import {
  BadgeCheck,
  Bot,
  Download,
  Flame,
  LayoutGrid,
  MessageSquareText,
  Monitor,
  Pencil,
  Server,
  Sparkles,
  TerminalSquare,
  WandSparkles,
  type LucideIcon
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { type AgentCatalogView, type Workflow } from '@keeco/shared/api';
import { workflowNodeKindTitle } from '@keeco/shared/agent';
import { EnterpriseCatalogSurface } from '@keeco/shared/pluginMarket';
import { WorkflowCreateModal } from '@keeco/shared/authoring/agentWorkflow/components/WorkflowCreateModal';
import { hasPermission, useAuth, useCurrentUser } from '@keeco/shared/auth';
import { formatFullDateTime, resolveAgentEffectiveProfile } from '@keeco/shared/domain';
import { useAgentCatalog, useSelfWorkflows } from '@keeco/shared/hooks';
import { CatalogBrowseControls, CatalogViewControls, QueryState } from '@keeco/components/basic';
import {
  CreateActionsDropdown,
  CatalogItem,
  OpenSkillImportDrawer,
  type CreateAction
} from '@keeco/components/advanced';
import { useTranslation } from 'react-i18next';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import {
  marketAgentEditorHref,
  marketPluginHref,
  marketWorkflowCreateHref,
  marketWorkflowEditorHref,
  marketplaceTabFromPath
} from './marketRoutes';
import type { CatalogBrowseOption } from '@keeco/components/basic';
import MaasPage from './MaasPage';
import { PersonalModelSettings } from './PersonalModelSettings';
import { Tabs } from '@keeco/components/basic';
import SkillsHubPage from './SkillsHubPage';
import { MarketPanel, marketPanelHref } from '../workspace/WorkspaceAppPanels';
import './MarketPage.css';
import './PluginLibraryPage.css';
import { useAccountConnection } from './ProfileUnifiedConnection';
import { ConnectedResources } from './ConnectedResources';
import { StandardPluginImportModal } from './StandardPluginImportModal';
import { SkillCommunityContribution } from './SkillCommunityContribution';

type AgentListTagId = 'all' | 'popular' | 'official' | 'selfBuilt';

interface MarketAgent {
  enterpriseProvided?: boolean;
  id: string;
  name: string;
  subtitle: string;
  description: string;
  tags: string[];
  listTags: Exclude<AgentListTagId, 'all'>[];
  icon: LucideIcon;
  avatarUrl?: string;
  agentKey?: string;
  publisher?: string;
  sourceLabel: string;
  rating?: number;
  usage: number;
  authoringId?: string;
}

const listTagOptions: CatalogBrowseOption<AgentListTagId>[] = [
  {
    get label() {
      return interfaceCopy('全部');
    },
    value: 'all',
    icon: LayoutGrid
  },
  {
    get label() {
      return interfaceCopy('热门');
    },
    value: 'popular',
    icon: Flame
  },
  {
    get label() {
      return interfaceCopy('官方');
    },
    value: 'official',
    icon: BadgeCheck
  },
  {
    get label() {
      return interfaceCopy('自研');
    },
    value: 'selfBuilt',
    icon: WandSparkles
  }
];

const agentIconMap: Record<string, LucideIcon> = {
  bot: Bot,
  briefcase: MessageSquareText,
  message: MessageSquareText,
  sparkles: Sparkles,
  terminal: TerminalSquare,
  wand: WandSparkles,
  workflow: Sparkles
};

export default function MarketPage() {
  useInterfaceLanguage();
  return <MarketPageContent />;
}

function MarketPageContent() {
  useInterfaceLanguage();
  const userRoles = useCurrentUser()?.roles ?? [];
  const signedIn = useSignedIn();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = marketplaceTabFromPath(location.pathname);
  const workflowsAvailable = useHostFeature('workflowCatalog');
  const [skillImportOpen, setSkillImportOpen] = useState(false);
  const [pluginImportOpen, setPluginImportOpen] = useState(false);
  const accountConnection = useAccountConnection();
  const localCatalog = accountConnection.data?.mode === 'local';
  const localAgentsView =
    activeTab === 'agents' &&
    searchParams.get('tab') === 'local' &&
    (localCatalog || readHostBridge() !== null);

  const createActions: CreateAction[] = [
    {
      key: 'plugin-import',
      label: interfaceCopy('导入插件'),
      icon: <Download size={14} />,
      onClick: () => setPluginImportOpen(true)
    },
    {
      key: 'agent',
      label: interfaceCopy('新建智能体'),
      icon: <Bot size={14} />,
      permissions: 'agent.manage',
      onClick: () => navigate(marketAgentEditorHref())
    },
    {
      key: 'model',
      label: interfaceCopy('新建模型'),
      icon: <Server size={14} />,
      onClick: () => navigate('/market/models?tab=connected')
    },
    {
      key: 'skill',
      label: interfaceCopy('导入开源技能'),
      icon: <Download size={14} />,
      permissions: 'agent.manage',
      onClick: () => setSkillImportOpen(true)
    },
    {
      key: 'workflow',
      visible: workflowsAvailable,
      label: interfaceCopy('新建工作流'),
      icon: <Sparkles size={14} />,
      permissions: ['workflow.author', 'agent.manage'],
      onClick: () => navigate(marketWorkflowCreateHref())
    },
    {
      key: 'workflow-ai',
      visible: workflowsAvailable,
      label: interfaceCopy('对话创建工作流'),
      icon: <WandSparkles size={14} />,
      permissions: ['workflow.author', 'agent.manage'],
      onClick: () => {
        navigate({
          pathname: '/agent',
          search: `?${new URLSearchParams({
            prompt:
              '我想创建一个工作流。请先和我确认它要解决的问题、输入输出和关键步骤，再把它起草成工作流草稿。'
          }).toString()}`
        });
      }
    }
  ];

  return (
    <main
      className="market-page workspace-app-page workspace-market-page workspace-market-shell"
      aria-label={interfaceCopy('应用商店')}
    >
      {location.state?.marketReturnTo && (
        <MarketDetailBack onBack={() => navigate('/market/agents')} />
      )}
      <MarketPanel
        expanded
        section={activeTab}
        onChange={(section) => navigate(marketPanelHref(section), { state: location.state })}
        actions={
          !localAgentsView && (
            <>
              {activeTab === 'plugins'
                ? signedIn && (
                    <Button
                      type="text"
                      onClick={() =>
                        setSearchParams((previous) => {
                          const next = new URLSearchParams(previous);
                          next.set('manage', 'runtime');
                          return next;
                        })
                      }
                    >
                      {interfaceCopy('插件管理')}
                    </Button>
                  )
                : null}
              {activeTab === 'plugins' ? (
                <Button
                  type="primary"
                  icon={<Download size={14} />}
                  onClick={() => setPluginImportOpen(true)}
                >
                  {interfaceCopy('导入插件')}
                </Button>
              ) : activeTab === 'skills' ? (
                signedIn && (
                  <>
                    <SkillCommunityContribution />
                    <Button
                      type="primary"
                      icon={<Download size={14} />}
                      disabled={!hasPermission(userRoles, 'agent.manage')}
                      onClick={() => setSkillImportOpen(true)}
                    >
                      {interfaceCopy('导入开源技能')}
                    </Button>
                  </>
                )
              ) : activeTab === 'models' && searchParams.get('tab') !== 'browse' ? null : (
                <CreateActionsDropdown
                  actions={createActions}
                  buttonClassName="market-create-button"
                />
              )}
            </>
          )
        }
      >
        {activeTab === 'models' ? (
          <>
            <Tabs
              activeKey={searchParams.get('tab') === 'browse' ? 'browse' : 'connected'}
              items={[
                { key: 'connected', label: interfaceCopy('已连接') },
                { key: 'browse', label: interfaceCopy('浏览') }
              ]}
              onChange={(tab) => setSearchParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set('tab', tab);
                return next;
              })}
            />
            {searchParams.get('tab') === 'browse'
              ? <MaasPage embedded localCatalog={localCatalog} />
              : <PersonalModelSettings />}
          </>
        ) : activeTab === 'plugins' ? (
          <PluginLibraryPanel />
        ) : activeTab === 'skills' ? (
          <SkillsHubPage embedded />
        ) : activeTab === 'workflows' ? (
          <HostFeatureBoundary feature="workflowCatalog">
            <WorkflowMarketplacePanel />
          </HostFeatureBoundary>
        ) : (
          <AgentMarketplacePanel localCatalog={localCatalog} />
        )}
      </MarketPanel>
      {activeTab === 'plugins' && searchParams.get('manage') === 'runtime' ? (
        <RuntimePluginManagement />
      ) : null}
      <OpenSkillImportDrawer open={skillImportOpen} onClose={() => setSkillImportOpen(false)} />
      {pluginImportOpen && (
        <StandardPluginImportModal
          onClose={() => setPluginImportOpen(false)}
          onImported={(revision) => {
            setPluginImportOpen(false);
            navigate(marketPluginHref(revision.packageKey, 'agent-plugins', revision.packageId), {
              state: marketDetailOrigin(location)
            });
          }}
        />
      )}
      <WorkflowCreateModal
        open={
          workflowsAvailable &&
          activeTab === 'workflows' &&
          searchParams.get('create') === 'workflow'
        }
        onCancel={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('create');
          setSearchParams(next, { replace: true });
        }}
        onCreated={(workflow) => navigate(marketWorkflowEditorHref(workflow.id), { replace: true })}
      />
    </main>
  );
}

function PluginLibraryPanel() {
  useInterfaceLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const signedIn = useSignedIn();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const sort = params.get('sort');

  if (!signedIn || !user?.tenantId) {
    return <GuestAccessEmpty description={interfaceCopy('登录后查看并组合当前租户开放的插件')} />;
  }

  return (
    <section className="plugin-library-page">
      <EnterpriseCatalogSurface
        mode="browse"
        tenantId={user.tenantId}
        canManage={hasPermission(user.roles ?? [], 'tenant.manage')}
        browse={{
          search: params.get('keyword') ?? '',
          source: params.get('source') ?? 'all',
          sort: sort === 'name' || sort === 'recent' ? sort : 'default',
          layout: params.get('layout') === 'list' ? 'list' : 'grid',
          view: params.get('view') === 'catalog' ? 'catalog' : 'installed'
        }}
        onBrowseChange={(browse) => {
          const next = new URLSearchParams(params);
          for (const [key, value, fallback] of [
            ['keyword', browse.search, ''],
            ['source', browse.source, 'all'],
            ['sort', browse.sort, 'default'],
            ['layout', browse.layout, 'grid'],
            ['view', browse.view ?? 'installed', 'installed']
          ]) {
            if (value === fallback) next.delete(key);
            else next.set(key, value);
          }
          setParams(next, { replace: true, state: location.state });
        }}
        onOpen={(document) =>
          navigate(
            marketPluginHref(document.product.packageKey, document.product.sourceNamespace),
            { state: marketDetailOrigin(location) }
          )
        }
      />
    </section>
  );
}

function AgentMarketplacePanel({ localCatalog = false }: { localCatalog?: boolean }) {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const externalAgentsAvailable = useHostFeature('externalAgents');
  const localAvailable = externalAgentsAvailable && (localCatalog || readHostBridge() !== null);
  const location = useLocation();
  const {
    tag,
    sort,
    setSort,
    layout: selectedLayout,
    setLayout
  } = useCatalogBrowseState(['default', 'popular', 'name'] as const);
  const catalogTag =
    tag.startsWith('category:') || listTagOptions.some((option) => option.value === tag)
      ? tag
      : 'all';
  const activeListTag =
    localAvailable && (searchParams.get('tab') === 'local' || tag === 'local') ? 'local' : catalogTag;
  const catalogView = searchParams.get('view') === 'catalog' || searchParams.get('tab') === 'local' ? 'catalog' : 'installed';
  const setActiveListTag = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value === 'local') {
      next.delete('tab');
      next.set('tag', 'local');
    }
    else {
      next.delete('tab');
      if (value === 'all') next.delete('tag');
      else next.set('tag', value);
    }
    setSearchParams(next, { replace: true, state: location.state });
  };
  const settings = useSettingsLayout();
  const layout = settings ? 'list' : selectedLayout;
  const deferredSearch = useDeferredValue(searchParams.get('keyword')?.trim() ?? '');

  const agentsQuery = useAgentCatalog(undefined, { enabled: signedIn });
  const categoryOptions = new Map<string, string>();
  for (const agent of agentsQuery.data ?? []) {
    for (const category of catalogCategories(agent))
      categoryOptions.set(`category:${category.value}`, category.label);
  }
  const agentFilterOptions: CatalogBrowseOption[] = [
    ...listTagOptions,
    ...Array.from(categoryOptions, ([value, label]) => ({ value, label }))
  ];

  const catalogAgents = useMemo(() => {
    const keyword = deferredSearch.toLocaleLowerCase();
    const items = (agentsQuery.data ?? [])
      .filter((view) => {
        const categories = catalogCategories(view);
        return (
          (!keyword ||
            [assetSearchText(view), view.key, view.id, ...categories.map((tag) => tag.label)]
              .join(' ')
              .toLocaleLowerCase()
              .includes(keyword)) &&
          (!activeListTag.startsWith('category:') ||
            categories.some((tag) => `category:${tag.value}` === activeListTag))
        );
      })
      .map((view) => agentFromView(view, view.listTags?.includes('mine') ?? false));
    const filtered =
      activeListTag === 'all' || activeListTag === 'local' || activeListTag.startsWith('category:')
        ? items
        : items.filter((agent) => agent.listTags.some((tag) => tag === activeListTag));
    return filtered.sort((left, right) =>
      sort === 'popular'
        ? right.usage - left.usage || left.name.localeCompare(right.name, interfaceLocale())
        : sort === 'name'
          ? left.name.localeCompare(right.name, interfaceLocale())
          : 0
    );
  }, [activeListTag, agentsQuery.data, sort, deferredSearch, i18n.language]);

  function openAgent(agent: MarketAgent) {
    navigate(`/market/agents/detail?id=${encodeURIComponent(agent.id)}`, {
      state: marketDetailOrigin(location)
    });
  }

  function editAgent(agent: MarketAgent) {
    if (!agent.authoringId) return;
    navigate(marketAgentEditorHref(agent.authoringId));
  }

  return (
    <Flex vertical gap={20} className="market-workspace">
      <Tabs aria-label={interfaceCopy('智能体视图')} activeKey={catalogView}
        items={[{ key: 'installed', label: interfaceCopy('已安装') }, { key: 'catalog', label: interfaceCopy('浏览') }]}
        onChange={view => {
          const next = new URLSearchParams(searchParams);
          next.set('view', view);
          next.delete('tab');
          setSearchParams(next, { replace: true, state: location.state });
        }} />
      <CatalogBrowseControls
        searchLabel={interfaceCopy('搜索智能体')}
        searchPlaceholder={interfaceCopy('搜索智能体名称、描述或标签')}
        searchValue={searchParams.get('keyword') ?? ''}
        onSearchChange={(value) => {
          const next = new URLSearchParams(searchParams);
          if (value) next.set('keyword', value);
          else next.delete('keyword');
          setSearchParams(next, { replace: true });
        }}
        filterLabel={interfaceCopy('智能体标签')}
        options={
          localAvailable
            ? [
                ...agentFilterOptions,
                { label: interfaceCopy('本地智能体'), value: 'local', icon: Monitor }
              ]
            : agentFilterOptions
        }
        value={activeListTag}
        onFilterChange={setActiveListTag}
        searchActions={
          activeListTag !== 'local' && (
            <CatalogViewControls
              allowLayoutChange={!settings}
              label={interfaceCopy('智能体目录')}
              sort={sort}
              sortOptions={[
                { value: 'default', label: interfaceCopy('默认排序') },
                { value: 'popular', label: interfaceCopy('最多使用') },
                { value: 'name', label: interfaceCopy('名称排序') }
              ]}
              onSortChange={setSort}
              layout={layout}
              onLayoutChange={setLayout}
            />
          )
        }
      />

      <div hidden={activeListTag === 'local' || catalogView !== 'catalog'}>
        <ConnectedResources kind="agents" keyword={deferredSearch} active={activeListTag !== 'local' && catalogView === 'catalog'} />
      </div>
      {activeListTag === 'local' ? (
        <ExternalAgentManager keyword={deferredSearch} installedOnly={catalogView === 'installed'} />
      ) : (
        <>
        <section aria-label={interfaceCopy('原生智能体')}>
        {localAvailable && signedIn && <h2>{interfaceCopy('原生智能体')}</h2>}
        <Spin spinning={signedIn && agentsQuery.isFetching && !agentsQuery.isLoading}>
          <QueryState
            layout="section"
            isLoading={signedIn && agentsQuery.isLoading}
            error={signedIn ? agentsQuery.error : null}
            data={signedIn ? catalogAgents : []}
            isEmpty={(data) => data.length === 0}
            empty={
              signedIn ? undefined : <GuestAccessEmpty description={t('auth.agentsAfterLogin')} />
            }
            emptyDescription={
              deferredSearch || activeListTag !== 'all'
                ? interfaceCopy('没有找到匹配的智能体')
                : localCatalog
                  ? interfaceCopy('暂无可用的原生智能体')
                  : interfaceCopy('暂无可使用的智能体')
            }
            onRetry={() => void agentsQuery.refetch()}
            skeleton={<AgentGridSkeleton count={4} layout={layout} />}
          >
            {(data) => (
              <section className="market-section" aria-label={interfaceCopy('智能体目录')}>
                <AgentCardGrid
                  agents={data}
                  layout={layout}
                  onLaunch={openAgent}
                  onEdit={editAgent}
                />
              </section>
            )}
          </QueryState>
        </Spin>
        </section>
        {localAvailable && signedIn && activeListTag === 'all' && <ExternalAgentManager keyword={deferredSearch} installedOnly={catalogView === 'installed'} grouped />}
        </>
      )}
    </Flex>
  );
}

function AgentCardGrid({
  agents,
  layout,
  onLaunch,
  onEdit
}: {
  agents: MarketAgent[];
  layout: 'list' | 'grid';
  onLaunch: (agent: MarketAgent) => void;
  onEdit: (agent: MarketAgent) => void;
}) {
  useInterfaceLanguage();
  return (
    <CatalogLayout layout={layout} surface="plain">
      <div className="market-agent-grid" data-layout={layout}>
        {agents.map((agent) => (
          <AgentCard key={agent.id} agent={agent} onLaunch={onLaunch} onEdit={onEdit} />
        ))}
      </div>
    </CatalogLayout>
  );
}

function WorkflowMarketplacePanel() {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const keyword = searchParams.get('keyword')?.trim().toLocaleLowerCase() ?? '';
  const location = useLocation();
  const {
    tag: activeTag,
    setTag: setActiveTag,
    sort,
    setSort,
    layout: selectedLayout,
    setLayout
  } = useCatalogBrowseState(['default', 'recent', 'name'] as const);
  const settings = useSettingsLayout();
  const layout = settings ? 'list' : selectedLayout;
  const workflowsQuery = useSelfWorkflows({ enabled: signedIn });
  const tagOptions = useMemo(
    () => workflowTagOptions(workflowsQuery.data ?? []),
    [workflowsQuery.data, i18n.language]
  );

  useEffect(() => {
    if (workflowsQuery.isLoading || workflowsQuery.error) return;
    if (tagOptions.some((option) => option.value === activeTag)) return;
    setActiveTag('all');
  }, [activeTag, tagOptions, setActiveTag, workflowsQuery.isLoading, workflowsQuery.error]);

  const workflows = useMemo(() => {
    const items = workflowsQuery.data ?? [];
    return items
      .filter((item) => {
        const tags = workflowCardTags(item);
        const matchesKeyword =
          !keyword ||
          [
            assetSearchText(item),
            item.id,
            ...tags.flatMap((tag) => [tag.value, tag.label]),
            ...(item.graph?.kinds ?? []).map((node) => workflowNodeKindTitle(node.kind))
          ]
            .join('\n')
            .toLocaleLowerCase()
            .includes(keyword);
        const matchesTag = activeTag === 'all' || tags.some((tag) => tag.value === activeTag);
        return matchesKeyword && matchesTag;
      })
      .sort((left, right) =>
        sort === 'recent'
          ? (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '') ||
            left.name.localeCompare(right.name, interfaceLocale())
          : sort === 'name'
            ? left.name.localeCompare(right.name, interfaceLocale())
            : 0
      );
  }, [activeTag, keyword, sort, workflowsQuery.data, i18n.language]);

  return (
    <section className="market-section" aria-label={interfaceCopy('工作流目录')}>
      <CatalogBrowseControls
        searchLabel={interfaceCopy('搜索工作流')}
        searchPlaceholder={interfaceCopy('搜索工作流名称、描述或节点')}
        searchValue={searchParams.get('keyword') ?? ''}
        onSearchChange={(value) => {
          const next = new URLSearchParams(searchParams);
          if (value) next.set('keyword', value);
          else next.delete('keyword');
          setSearchParams(next, { replace: true });
        }}
        filterLabel={interfaceCopy('工作流标签')}
        options={tagOptions}
        value={activeTag}
        onFilterChange={setActiveTag}
        searchActions={
          <CatalogViewControls
            allowLayoutChange={!settings}
            label={interfaceCopy('工作流目录')}
            sort={sort}
            sortOptions={[
              { value: 'default', label: interfaceCopy('默认排序') },
              { value: 'recent', label: interfaceCopy('最近更新') },
              { value: 'name', label: interfaceCopy('名称排序') }
            ]}
            onSortChange={setSort}
            layout={layout}
            onLayoutChange={setLayout}
          />
        }
      />
      <QueryState
        layout="fill"
        isLoading={signedIn && workflowsQuery.isLoading}
        error={signedIn ? workflowsQuery.error : null}
        data={signedIn ? workflows : []}
        isEmpty={(data) => data.length === 0}
        empty={
          signedIn ? undefined : <GuestAccessEmpty description={t('auth.workflowsAfterLogin')} />
        }
        emptyDescription={
          keyword || activeTag !== 'all'
            ? interfaceCopy('没有匹配的工作流')
            : interfaceCopy('暂无可用工作流')
        }
        onRetry={() => {
          void workflowsQuery.refetch();
        }}
      >
        {(data) => (
          <CatalogLayout layout={layout} surface="plain">
            <div className="market-plugin-grid" data-layout={layout}>
              {data.map((workflow) => (
                <WorkflowMarketCard
                  key={workflow.id}
                  workflow={workflow}
                  onOpen={() =>
                    navigate(`/market/workflows/detail?id=${encodeURIComponent(workflow.id)}`, {
                      state: marketDetailOrigin(location)
                    })
                  }
                />
              ))}
            </div>
          </CatalogLayout>
        )}
      </QueryState>
    </section>
  );
}

function WorkflowMarketCard({ workflow, onOpen }: { workflow: Workflow; onOpen: () => void }) {
  useInterfaceLanguage();
  const tags = workflowCardTags(workflow);
  const nodeCount = workflow.graph?.nodeCount ?? 0;
  return (
    <CatalogItem
      className="market-plugin-card"
      item={{
        title: workflow.name,
        identifier: workflow.id,
        description: workflow.description?.trim() || '',
        icon: <Sparkles size={22} strokeWidth={1.75} />,
        source: interfaceCopy('工作流'),
        tags: tags.map((tag) => tag.label),
        status: workflowReleaseStatusView(workflow.releaseStatus).label,
        meta: (
          <>
            <span>
              {nodeCount > 0
                ? interfaceCopy('{{v0}} 个节点', { v0: nodeCount })
                : interfaceCopy('尚未编排节点')}
            </span>
            {workflow.updatedAt
              ? interfaceCopy(' · 更新于 {{v0}}', { v0: formatFullDateTime(workflow.updatedAt) })
              : ''}
          </>
        )
      }}
      onOpen={onOpen}
    />
  );
}

function workflowTagOptions(workflows: readonly Workflow[]): CatalogBrowseOption[] {
  const options = new Map<string, string>();
  for (const workflow of workflows) {
    for (const tag of workflowCardTags(workflow)) {
      if (!options.has(tag.value)) options.set(tag.value, tag.label);
    }
  }
  return [
    { label: interfaceCopy('全部'), value: 'all', icon: LayoutGrid },
    ...Array.from(options, ([value, label]) => ({ value, label }))
  ];
}

function workflowCardTags(workflow: Workflow) {
  return catalogCategories(workflow);
}

function workflowReleaseStatusView(status: Workflow['releaseStatus']): {
  label: string;
  tone: 'ready' | 'pending' | 'revoked';
} {
  if (status === 'revoked') return { label: interfaceCopy('已撤销'), tone: 'revoked' };
  if (status === 'stable') return { label: interfaceCopy('已发布'), tone: 'ready' };
  if (status === 'beta' || status === 'canary')
    return { label: interfaceCopy('灰度中'), tone: 'pending' };
  return { label: interfaceCopy('未发布'), tone: 'pending' };
}

function AgentGridSkeleton({ count, layout }: { count: number; layout: 'list' | 'grid' }) {
  useInterfaceLanguage();
  return (
    <div className="market-agent-grid" data-layout={layout} aria-busy="true" role="status">
      {Array.from({ length: count }, (_, index) => (
        <Card
          key={`skeleton-${index}`}
          className="market-agent-card market-agent-card-skeleton"
          variant="outlined"
          bodySpacing="compact"
        >
          <Flex gap={12} align="center">
            <Skeleton.Avatar active shape="square" size={48} />
            <Skeleton active title={{ width: '68%' }} paragraph={{ rows: 1, width: ['42%'] }} />
          </Flex>
          <Skeleton
            className="market-agent-skeleton-body"
            active
            title={false}
            paragraph={{ rows: 3, width: ['100%', '92%', '76%'] }}
          />
          <Skeleton active title={false} paragraph={{ rows: 1, width: ['48%'] }} />
        </Card>
      ))}
    </div>
  );
}

function AgentCard({
  agent,
  onLaunch,
  onEdit
}: {
  agent: MarketAgent;
  onLaunch: (agent: MarketAgent) => void;
  onEdit: (agent: MarketAgent) => void;
}) {
  useInterfaceLanguage();
  const Icon = agent.icon;
  return (
    <CatalogItem
      className="market-agent-card"
      ariaLabel={interfaceCopy('{{v0}}，查看详情', { v0: agent.name })}
      item={{
        title: agent.name,
        identifier: agent.agentKey || agent.id,
        enterpriseProvided: agent.enterpriseProvided,
        description: agent.description || agent.subtitle || '',
        icon: agent.avatarUrl ? <img src={agent.avatarUrl} alt="" /> : <Icon size={22} />,
        source: agent.publisher || interfaceCopy('平台'),
        tags: agent.tags,
        status: resolveStatusBadge(agent)?.label,
        meta:
          agent.usage > 0
            ? interfaceCopy('使用 {{v0}} 次', { v0: formatCompactNumber(agent.usage) })
            : undefined
      }}
      onOpen={() => onLaunch(agent)}
      actions={
        <>
          {agent.authoringId ? (
            <Button
              className="market-edit-button"
              type="text"
              size="small"
              icon={<Pencil size={14} />}
              onClick={() => onEdit(agent)}
            >
              {interfaceCopy('编辑')}
            </Button>
          ) : null}
        </>
      }
    />
  );
}

function resolveStatusBadge(
  agent: MarketAgent
): { label: string; tone: 'official' | 'self' | 'mine' } | null {
  if (agent.listTags.includes('official'))
    return { label: interfaceCopy('官方'), tone: 'official' };
  if (agent.listTags.includes('selfBuilt')) return { label: interfaceCopy('自研'), tone: 'self' };
  if (agent.sourceLabel === '官方') return { label: interfaceCopy('官方'), tone: 'official' };
  if (agent.sourceLabel === '自研') return { label: interfaceCopy('自研'), tone: 'self' };
  if (agent.sourceLabel === '个人') return { label: interfaceCopy('我的'), tone: 'mine' };
  return null;
}

function hasRating(value?: number): value is number {
  return typeof value === 'number' && value > 0;
}

function formatCompactNumber(value: number) {
  if (value >= 1000) {
    const scaled = value / 1000;
    const digits = Number.isInteger(scaled) ? 0 : 1;
    return `${scaled.toFixed(digits)}k`;
  }
  return String(value);
}

function agentFromView(view: AgentCatalogView, owned = false): MarketAgent {
  const profile = resolveAgentEffectiveProfile(view);
  const listTags = resolveListTags(view);
  return {
    id: view.id,
    enterpriseProvided: view.enterpriseProvided,
    name: profile.name,
    subtitle: profile.subtitle,
    description: profile.description,
    tags: profile.tags,
    listTags,
    icon: agentIconMap[view.icon] ?? Bot,
    avatarUrl: profile.avatarUrl || undefined,
    agentKey: view.key?.trim() || undefined,
    publisher: view.publisher?.trim() || undefined,
    sourceLabel: resolveSourceLabel(view.source, listTags, view),
    rating: hasRating(view.rating) ? view.rating : undefined,
    usage: view.usageCount ?? 0,
    authoringId: owned ? view.agentDefinitionId?.trim() || undefined : undefined
  };
}

function resolveListTags(view: AgentCatalogView): Exclude<AgentListTagId, 'all'>[] {
  const tags = new Set<Exclude<AgentListTagId, 'all'>>();
  for (const tag of view.listTags ?? []) {
    if (isListTag(tag)) tags.add(tag);
  }
  if (view.isHot) tags.add('popular');
  switch ((view.source ?? '').toLowerCase()) {
    case 'official':
      tags.add('official');
      break;
    case 'tenant_custom':
    case 'self_built':
    case 'selfbuilt':
      tags.add('selfBuilt');
      break;
    default:
      break;
  }
  return [...tags];
}

function resolveSourceLabel(
  source: string | undefined,
  listTags: Exclude<AgentListTagId, 'all'>[],
  view: AgentCatalogView
): string {
  switch ((source ?? '').toLowerCase()) {
    case 'official':
      return interfaceCopy('官方');
    case 'community':
      return interfaceCopy('社区');
    case 'tenant_custom':
    case 'self_built':
    case 'selfbuilt':
      return view.listTags?.includes('mine') ? interfaceCopy('个人') : interfaceCopy('自研');
    default:
      break;
  }
  if (listTags.includes('official')) return interfaceCopy('官方');
  if (view.listTags?.includes('mine')) return interfaceCopy('个人');
  if (listTags.includes('selfBuilt')) return interfaceCopy('自研');
  return interfaceCopy('平台');
}

function isListTag(value: string): value is Exclude<AgentListTagId, 'all'> {
  return ['popular', 'official', 'selfBuilt'].includes(value);
}
