import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { assetSearchText } from '@keeco/contracts';
import { ExternalAgentManager } from '../permissions/ExternalAgentManager';
import { readHostBridge } from '../../shared/host/hostBridge';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import GenuiCatalogPage from './GenuiCatalogPage';
import { MarketDetailBack, marketDetailOrigin } from './MarketDetailBack';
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
import { hasPermission, useAuth } from '@keeco/shared/auth';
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
import SkillsHubPage from './SkillsHubPage';
import { MarketPanel, marketPanelHref } from '../workspace/WorkspaceAppPanels';
import './MarketPage.css';
import './PluginLibraryPage.css';
import { useAccountConnection } from './ProfileUnifiedConnection';
import { ConnectedResources } from './ConnectedResources';
import { StandardPluginImportModal } from './StandardPluginImportModal';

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

const agentListTagLabels: Record<Exclude<AgentListTagId, 'all'>, string> = {
  get popular() {
    return interfaceCopy('热门');
  },
  get official() {
    return interfaceCopy('官方');
  },
  get selfBuilt() {
    return interfaceCopy('自研');
  }
};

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
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab =
    searchParams.get('view') === 'explore' || location.pathname === '/market'
      ? 'explore'
      : marketplaceTabFromPath(location.pathname);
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
      onClick: () => navigate('/profile/model-access')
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
      label: interfaceCopy('新建工作流'),
      icon: <Sparkles size={14} />,
      permissions: ['workflow.author', 'agent.manage'],
      onClick: () => navigate(marketWorkflowCreateHref())
    },
    {
      key: 'workflow-ai',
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
            <CreateActionsDropdown actions={createActions} buttonClassName="market-create-button" />
          )
        }
      >
        {!localAgentsView && (activeTab === 'models' || activeTab === 'agents') && (
          <ConnectedResources kind={activeTab} />
        )}
        {activeTab === 'genui' ? (
          <GenuiCatalogPage />
        ) : activeTab === 'models' ? (
          <MaasPage embedded localCatalog={localCatalog} />
        ) : activeTab === 'plugins' ? (
          <PluginLibraryPanel />
        ) : activeTab === 'skills' ? (
          <SkillsHubPage embedded />
        ) : activeTab === 'workflows' ? (
          <WorkflowMarketplacePanel />
        ) : (
          <AgentMarketplacePanel localCatalog={localCatalog} />
        )}
      </MarketPanel>
      <OpenSkillImportDrawer open={skillImportOpen} onClose={() => setSkillImportOpen(false)} />
      {pluginImportOpen && (
        <StandardPluginImportModal
          onClose={() => setPluginImportOpen(false)}
          onImported={(revision) => {
            setPluginImportOpen(false);
            navigate(marketPluginHref(revision.packageKey, 'agent-plugins', revision.packageId));
          }}
        />
      )}
      <WorkflowCreateModal
        open={activeTab === 'workflows' && searchParams.get('create') === 'workflow'}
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
          layout: params.get('layout') === 'grid' ? 'grid' : 'list'
        }}
        onBrowseChange={(browse) => {
          const next = new URLSearchParams(params);
          for (const [key, value, fallback] of [
            ['keyword', browse.search, ''],
            ['source', browse.source, 'all'],
            ['sort', browse.sort, 'default'],
            ['layout', browse.layout, 'list']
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
  const localAvailable = localCatalog || readHostBridge() !== null;
  const [catalogTag, setCatalogTag] = useState<AgentListTagId>('all');
  const activeListTag =
    localAvailable && searchParams.get('tab') === 'local' ? 'local' : catalogTag;
  const setActiveListTag = (value: AgentListTagId | 'local') => {
    const next = new URLSearchParams(searchParams);
    if (value === 'local') next.set('tab', 'local');
    else {
      next.delete('tab');
      setCatalogTag(value);
    }
    setSearchParams(next, { replace: true });
  };
  const [sort, setSort] = useState<'default' | 'popular' | 'name'>('default');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');
  const deferredSearch = useDeferredValue(searchParams.get('keyword')?.trim() ?? '');

  const agentsQuery = useAgentCatalog(deferredSearch, { enabled: signedIn });

  const catalogAgents = useMemo(() => {
    const items = (agentsQuery.data ?? []).map((view) =>
      agentFromView(view, view.listTags?.includes('mine') ?? false)
    );
    const filtered =
      activeListTag === 'all' || activeListTag === 'local'
        ? items
        : items.filter((agent) => agent.listTags.includes(activeListTag));
    return filtered.sort((left, right) =>
      sort === 'popular'
        ? right.usage - left.usage || left.name.localeCompare(right.name, interfaceLocale())
        : sort === 'name'
          ? left.name.localeCompare(right.name, interfaceLocale())
          : 0
    );
  }, [activeListTag, agentsQuery.data, sort]);

  function openAgent(agent: MarketAgent) {
    navigate(`/market/agents/detail?id=${encodeURIComponent(agent.id)}`);
  }

  function editAgent(agent: MarketAgent) {
    if (!agent.authoringId) return;
    navigate(marketAgentEditorHref(agent.authoringId));
  }

  return (
    <Flex vertical gap={20} className="market-workspace">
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
                ...listTagOptions,
                { label: interfaceCopy('本地智能体'), value: 'local', icon: Monitor }
              ]
            : listTagOptions
        }
        value={activeListTag}
        onFilterChange={setActiveListTag}
        searchActions={
          activeListTag !== 'local' && (
            <CatalogViewControls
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

      {activeListTag === 'local' ? (
        <ExternalAgentManager keyword={deferredSearch} />
      ) : (
        <Spin spinning={signedIn && agentsQuery.isFetching && !agentsQuery.isLoading}>
          <QueryState
            layout="fill"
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
                  ? interfaceCopy('本机暂无已安装的智能体')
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
  const [activeTag, setActiveTag] = useState('all');
  const [sort, setSort] = useState<'default' | 'recent' | 'name'>('default');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');
  const workflowsQuery = useSelfWorkflows({ enabled: signedIn });
  const tagOptions = useMemo(
    () => workflowTagOptions(workflowsQuery.data ?? []),
    [workflowsQuery.data]
  );

  useEffect(() => {
    if (tagOptions.some((option) => option.value === activeTag)) return;
    setActiveTag('all');
  }, [activeTag, tagOptions]);

  const workflows = useMemo(() => {
    const items = workflowsQuery.data ?? [];
    return items
      .filter((item) => {
        const tags = workflowCardTags(item);
        const matchesKeyword =
          !keyword ||
          [assetSearchText(item), ...tags.flatMap((tag) => [tag.value, tag.label])]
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
  }, [activeTag, keyword, sort, workflowsQuery.data]);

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
                    navigate(`/market/workflows/detail?id=${encodeURIComponent(workflow.id)}`)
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
        description: workflow.description?.trim() || '',
        icon: <Sparkles size={22} strokeWidth={1.75} />,
        source: interfaceCopy('工作流'),
        tags: tags.map((tag) => tag.label),
        tagCounts: Object.fromEntries(tags.map((tag) => [tag.label, tag.count])),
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

interface WorkflowCardTag {
  value: string;
  label: string;
  count: number;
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

function workflowCardTags(workflow: Workflow): WorkflowCardTag[] {
  const tags = new Map<string, WorkflowCardTag>();
  for (const value of workflow.tags ?? []) {
    const normalized = value.trim();
    if (normalized) tags.set(normalized, { value: normalized, label: normalized, count: 1 });
  }
  for (const { kind, count } of workflow.graph?.kinds ?? []) {
    if (count <= 0 || kind === 'Start' || kind === 'End') continue;
    const translated = workflowNodeKindTitle(kind);
    tags.set(kind, {
      value: kind,
      label: translated === '工作流节点' ? kind : translated,
      count
    });
  }
  return Array.from(tags.values());
}

function workflowReleaseStatusView(status: Workflow['releaseStatus']): {
  label: string;
  tone: 'ready' | 'pending' | 'revoked';
} {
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
        enterpriseProvided: agent.enterpriseProvided,
        description: agent.description || agent.subtitle || '',
        icon: agent.avatarUrl ? <img src={agent.avatarUrl} alt="" /> : <Icon size={22} />,
        source: agent.publisher || interfaceCopy('平台'),
        tags: agent.tags.filter(
          (tag) => !Object.values(agentListTagLabels).includes(tag) && tag !== '我的'
        ),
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
