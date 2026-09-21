import {
  App,
  Avatar,
  Button,
  Card,
  Col,
  Flex,
  Row,
  Tabs,
  Skeleton,
  Spin,
  Tag,
  Typography
} from 'antd';
import {
  ArrowUpRight,
  BadgeCheck,
  Bot,
  Download,
  Flame,
  Heart,
  LayoutGrid,
  MessageSquareText,
  Pencil,
  Play,
  Plug,
  Server,
  Sparkles,
  TerminalSquare,
  WandSparkles,
  type LucideIcon
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { type AaasAgentView, type Workflow } from '@tlaic/shared/api';
import { workflowNodeKindTitle } from '@tlaic/shared/agent';
import { EnterpriseCatalogSurface } from '@tlaic/shared/pluginMarket';
import { WorkflowCreateModal } from '@tlaic/shared/authoring/agentWorkflow/components/WorkflowCreateModal';
import { hasPermission, useAuth } from '@tlaic/shared/auth';
import { formatFullDateTime, resolveAgentEffectiveProfile } from '@tlaic/shared/domain';
import {
  useAaasDiscoverAgents,
  useAaasMineAgents,
  useSelfWorkflows,
  useSetAgentFavorite
} from '@tlaic/shared/hooks';
import {
  CreateActionsDropdown,
  OpenSkillImportDrawer,
  ProPageContainer,
  QueryState,
  type CreateAction
} from '@tlaic/shared/ui';
import { useTranslation } from 'react-i18next';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import {
  agentLaunchPath,
  agentMentionNavigationState,
  isRegularPlatformNativeAgent,
  type AgentLaunchSummary
} from '../agentLaunchNavigation';
import {
  marketPathForTab,
  marketAgentEditorHref,
  marketPluginHref,
  marketWorkflowCreateHref,
  marketWorkflowEditorHref,
  marketplaceTabFromKey,
  marketplaceTabFromPath,
  marketplaceTabItems
} from './marketRoutes';
import { MarketplaceTagFilter, type MarketplaceTagOption } from './MarketplaceTagFilter';
import MaasPage from './MaasPage';
import SkillsHubPage from './SkillsHubPage';
import { CollaborationThemeProvider } from './CollaborationThemeProvider';
import './MarketPage.css';
import './PluginLibraryPage.css';

const { Text, Paragraph } = Typography;

type AgentListTagId = 'all' | 'popular' | 'official' | 'selfBuilt';

interface AaasAgent {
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
  favorite: boolean;
  authoringId?: string;
  launchMode?: string;
  launchRoute?: string;
  runtimeProvider?: string;
  runtimeClass?: string;
}

const listTagOptions: MarketplaceTagOption<AgentListTagId>[] = [
  { label: '全部', value: 'all', icon: LayoutGrid },
  { label: '热门', value: 'popular', icon: Flame },
  { label: '官方', value: 'official', icon: BadgeCheck },
  { label: '自研', value: 'selfBuilt', icon: WandSparkles }
];

const agentListTagLabels: Record<Exclude<AgentListTagId, 'all'>, string> = {
  popular: '热门',
  official: '官方',
  selfBuilt: '自研'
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
  const location = useLocation();
  return (
    <CollaborationThemeProvider enabled={marketplaceTabFromPath(location.pathname) === 'plugins'}>
      <MarketPageContent />
    </CollaborationThemeProvider>
  );
}

function MarketPageContent() {
  const location = useLocation();
  const navigate = useNavigate();
  const activeTab = marketplaceTabFromPath(location.pathname);
  const [searchParams, setSearchParams] = useSearchParams();
  const [skillImportOpen, setSkillImportOpen] = useState(false);

  const createActions: CreateAction[] = [
    {
      key: 'agent',
      label: '新建智能体',
      icon: <Bot size={14} />,
      permissions: 'agent.manage',
      onClick: () => navigate(marketAgentEditorHref())
    },
    {
      key: 'model',
      label: '新建模型',
      icon: <Server size={14} />,
      onClick: () => navigate('/profile/model-access')
    },
    {
      key: 'skill',
      label: '导入开源技能',
      icon: <Download size={14} />,
      permissions: 'agent.manage',
      onClick: () => setSkillImportOpen(true)
    },
    {
      key: 'workflow',
      label: '新建工作流',
      icon: <Sparkles size={14} />,
      permissions: ['workflow.author', 'agent.manage'],
      onClick: () => navigate(marketWorkflowCreateHref())
    },
    {
      key: 'workflow-ai',
      label: '对话创建工作流',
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
    <ProPageContainer
      className={`aaas-page${activeTab === 'plugins' ? ' collaboration-theme plugin-library-surface' : ''}`}
      scrollable
    >
      <div className="aaas-market-header">
        <Tabs
          className="aaas-market-tabs"
          activeKey={activeTab}
          items={marketplaceTabItems}
          onChange={(key) => {
            const next = marketplaceTabFromKey(key);
            if (next === activeTab) return;
            navigate(marketPathForTab(next));
          }}
        />
        <CreateActionsDropdown actions={createActions} buttonClassName="aaas-create-button" />
      </div>
      {activeTab === 'models' ? (
        <MaasPage embedded />
      ) : activeTab === 'plugins' ? (
        <PluginLibraryPanel />
      ) : activeTab === 'skills' ? (
        <SkillsHubPage embedded />
      ) : activeTab === 'workflows' ? (
        <WorkflowMarketplacePanel />
      ) : (
        <AgentMarketplacePanel />
      )}
      <OpenSkillImportDrawer open={skillImportOpen} onClose={() => setSkillImportOpen(false)} />
      <WorkflowCreateModal
        open={activeTab === 'workflows' && searchParams.get('create') === 'workflow'}
        onCancel={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('create');
          setSearchParams(next, { replace: true });
        }}
        onCreated={(workflow) => navigate(marketWorkflowEditorHref(workflow.id), { replace: true })}
      />
    </ProPageContainer>
  );
}

function PluginLibraryPanel() {
  const navigate = useNavigate();
  const signedIn = useSignedIn();
  const { user } = useAuth();

  if (!signedIn || !user?.tenantId) {
    return <GuestAccessEmpty description="登录后查看并组合当前租户开放的插件" />;
  }

  return (
    <section className="plugin-library-page">
      <header className="plugin-library-intro">
        <span className="plugin-library-intro__icon" aria-hidden>
          <Plug size={23} strokeWidth={1.7} />
        </span>
        <div>
          <h1>插件库</h1>
          <p>发现工具与能力，在协作中按需搭配。</p>
        </div>
      </header>
      <EnterpriseCatalogSurface
        tenantId={user.tenantId}
        canManage={hasPermission(user.roles ?? [], 'tenant.manage')}
        onOpen={(document) =>
          navigate(marketPluginHref(document.product.packageKey, document.product.sourceNamespace))
        }
      />
    </section>
  );
}

function AgentMarketplacePanel() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { message } = App.useApp();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const [activeListTag, setActiveListTag] = useState<AgentListTagId>('all');
  const deferredSearch = useDeferredValue(searchParams.get('keyword')?.trim() ?? '');

  const mineQuery = useAaasMineAgents(deferredSearch, { enabled: signedIn });
  const discoverQuery = useAaasDiscoverAgents(deferredSearch, { enabled: signedIn });
  const setFavoriteRequest = useSetAgentFavorite();

  const mineAgents = useMemo(
    () => (mineQuery.data ?? []).map((view) => agentFromView(view, true)),
    [mineQuery.data]
  );
  const discoverAgents = useMemo(
    () => (discoverQuery.data ?? []).map((view) => agentFromView(view)),
    [discoverQuery.data]
  );

  const catalogAgents = useMemo(() => {
    const seen = new Set<string>();
    const items: AaasAgent[] = [];
    for (const agent of [...mineAgents, ...discoverAgents]) {
      if (seen.has(agent.id)) continue;
      seen.add(agent.id);
      items.push(agent);
    }
    if (activeListTag === 'all') return items;
    return items.filter((agent) => agent.listTags.includes(activeListTag));
  }, [activeListTag, discoverAgents, mineAgents]);

  function openAgent(agent: AaasAgent) {
    const summary: AgentLaunchSummary = {
      id: agent.id,
      name: agent.name,
      subtitle: agent.subtitle,
      avatarUrl: agent.avatarUrl
    };
    if (isRegularPlatformNativeAgent(agent)) {
      navigate('/', { state: agentMentionNavigationState(summary) });
      return;
    }
    navigate(agentLaunchPath(agent.id), { state: { agent: summary } });
  }

  function editAgent(agent: AaasAgent) {
    if (!agent.authoringId) return;
    navigate(marketAgentEditorHref(agent.authoringId));
  }

  async function toggleFavorite(agent: AaasAgent) {
    try {
      const result = await setFavoriteRequest.mutateAsync({
        id: agent.id,
        body: { favorite: !agent.favorite }
      });
      void message.success(result.favorite ? '已收藏到我的智能体' : '已取消收藏');
    } catch (error) {
      void message.error((error as Error).message || '收藏状态更新失败');
    }
  }

  return (
    <Flex vertical gap={20} className="aaas-workspace">
      <MarketplaceTagFilter
        ariaLabel="智能体标签"
        options={listTagOptions}
        value={activeListTag}
        onChange={setActiveListTag}
      />

      <Spin
        spinning={
          signedIn && (mineQuery.isFetching || discoverQuery.isFetching) && !mineQuery.isLoading
        }
      >
        <QueryState
          isLoading={signedIn && (mineQuery.isLoading || discoverQuery.isLoading)}
          error={signedIn ? (mineQuery.error ?? discoverQuery.error) : null}
          data={signedIn ? catalogAgents : []}
          isEmpty={(data) => data.length === 0}
          empty={
            signedIn ? undefined : <GuestAccessEmpty description={t('auth.agentsAfterLogin')} />
          }
          emptyDescription={
            deferredSearch || activeListTag !== 'all'
              ? '没有找到匹配的智能体'
              : '暂无可使用的智能体'
          }
          onRetry={() => {
            void mineQuery.refetch();
            void discoverQuery.refetch();
          }}
          skeleton={<AgentGridSkeleton count={4} />}
        >
          {(data) => (
            <section className="aaas-section" aria-label="智能体目录">
              <AgentCardGrid
                agents={data}
                onLaunch={openAgent}
                onFavorite={toggleFavorite}
                onEdit={editAgent}
              />
            </section>
          )}
        </QueryState>
      </Spin>
    </Flex>
  );
}

function AgentCardGrid({
  agents,
  onLaunch,
  onFavorite,
  onEdit
}: {
  agents: AaasAgent[];
  onLaunch: (agent: AaasAgent) => void;
  onFavorite: (agent: AaasAgent) => void;
  onEdit: (agent: AaasAgent) => void;
}) {
  return (
    <Row gutter={[16, 16]} className="aaas-agent-grid">
      {agents.map((agent) => (
        <Col key={agent.id} xs={24} sm={12} lg={8} xl={6} xxl={6}>
          <AgentCard agent={agent} onLaunch={onLaunch} onFavorite={onFavorite} onEdit={onEdit} />
        </Col>
      ))}
    </Row>
  );
}

function WorkflowMarketplacePanel() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const keyword = searchParams.get('keyword')?.trim().toLocaleLowerCase() ?? '';
  const [activeTag, setActiveTag] = useState('all');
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
    return items.filter((item) => {
      const tags = workflowCardTags(item);
      const matchesKeyword =
        !keyword ||
        [item.name, item.description ?? '', ...tags.flatMap((tag) => [tag.value, tag.label])]
          .join('\n')
          .toLocaleLowerCase()
          .includes(keyword);
      const matchesTag = activeTag === 'all' || tags.some((tag) => tag.value === activeTag);
      return matchesKeyword && matchesTag;
    });
  }, [activeTag, keyword, workflowsQuery.data]);

  return (
    <section className="aaas-section" aria-label="工作流目录">
      <MarketplaceTagFilter
        ariaLabel="工作流标签"
        options={tagOptions}
        value={activeTag}
        onChange={setActiveTag}
      />
      <QueryState
        isLoading={signedIn && workflowsQuery.isLoading}
        error={signedIn ? workflowsQuery.error : null}
        data={signedIn ? workflows : []}
        isEmpty={(data) => data.length === 0}
        empty={
          signedIn ? undefined : <GuestAccessEmpty description={t('auth.workflowsAfterLogin')} />
        }
        emptyDescription={keyword || activeTag !== 'all' ? '没有匹配的工作流' : '暂无可用工作流'}
        onRetry={() => {
          void workflowsQuery.refetch();
        }}
      >
        {(data) => (
          <div className="aaas-plugin-grid">
            {data.map((workflow) => (
              <WorkflowMarketCard
                key={workflow.id}
                workflow={workflow}
                onOpen={() => navigate(marketWorkflowEditorHref(workflow.id))}
              />
            ))}
          </div>
        )}
      </QueryState>
    </section>
  );
}

function WorkflowMarketCard({ workflow, onOpen }: { workflow: Workflow; onOpen: () => void }) {
  const status = workflowReleaseStatusView(workflow.releaseStatus);
  const nodeCount = workflow.graph?.nodeCount ?? 0;
  const description = workflow.description?.trim();
  const tags = workflowCardTags(workflow);
  const visibleTags = tags.slice(0, 3);
  const extraTags = tags.length - visibleTags.length;

  return (
    <Card
      className="market-plugin-card aaas-plugin-card"
      variant="outlined"
      styles={{ body: { padding: 0 } }}
      onClick={onOpen}
    >
      <div className="market-plugin-card-inner">
        <Flex className="market-plugin-head" gap={12} align="center">
          <Avatar
            className="market-plugin-avatar market-plugin-avatar-skill"
            shape="square"
            size={48}
            icon={<Sparkles size={22} strokeWidth={1.75} />}
          />
          <div className="market-plugin-copy">
            <Flex className="market-plugin-title-row" gap={8} align="center">
              <Text className="market-plugin-name" strong ellipsis={{ tooltip: workflow.name }}>
                {workflow.name}
              </Text>
              <Tag
                className={`market-plugin-status market-plugin-status-${status.tone}`}
                variant="filled"
              >
                {status.label}
              </Tag>
            </Flex>
            <Text className="market-plugin-key" type="secondary">
              {nodeCount > 0 ? `${nodeCount} 个节点` : '尚未编排节点'}
            </Text>
          </div>
        </Flex>
        <div className="market-plugin-body">
          <Paragraph
            className="market-plugin-description"
            type="secondary"
            ellipsis={{ rows: 3, tooltip: description || '暂无描述' }}
          >
            {description || '暂无描述'}
          </Paragraph>
        </div>
        <div className="market-plugin-tags" aria-label={`${workflow.name}的标签`}>
          {visibleTags.map((tag) => (
            <Tag key={tag.value} className="market-plugin-tag" variant="filled">
              <span className="market-plugin-tag-label">{tag.label}</span>
              {tag.count > 1 ? <span className="market-plugin-tag-count">{tag.count}</span> : null}
            </Tag>
          ))}
          {extraTags > 0 ? (
            <Tag className="market-plugin-tag market-plugin-tag-more" variant="filled">
              +{extraTags}
            </Tag>
          ) : null}
        </div>
        <Flex className="market-plugin-footer" gap={8} align="center" justify="space-between">
          <Text type="secondary">
            {workflow.updatedAt ? `更新于 ${formatFullDateTime(workflow.updatedAt)}` : ''}
          </Text>
        </Flex>
        <div className="market-plugin-actions">
          <Button
            className="market-plugin-open-button"
            type="primary"
            size="small"
            icon={<ArrowUpRight size={14} />}
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            打开编排
          </Button>
        </div>
      </div>
    </Card>
  );
}

interface WorkflowCardTag {
  value: string;
  label: string;
  count: number;
}

function workflowTagOptions(workflows: readonly Workflow[]): MarketplaceTagOption[] {
  const options = new Map<string, string>();
  for (const workflow of workflows) {
    for (const tag of workflowCardTags(workflow)) {
      if (!options.has(tag.value)) options.set(tag.value, tag.label);
    }
  }
  return [
    { label: '全部', value: 'all', icon: LayoutGrid },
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
  if (status === 'stable') return { label: '已发布', tone: 'ready' };
  if (status === 'beta' || status === 'canary') return { label: '灰度中', tone: 'pending' };
  return { label: '未发布', tone: 'pending' };
}

function AgentGridSkeleton({ count }: { count: number }) {
  return (
    <Row gutter={[16, 16]} className="aaas-agent-grid" aria-busy="true" role="status">
      {Array.from({ length: count }, (_, index) => (
        <Col key={`skeleton-${index}`} xs={24} sm={12} lg={8} xl={6} xxl={6}>
          <Card
            className="aaas-agent-card aaas-agent-card-skeleton"
            variant="outlined"
            styles={{ body: { padding: 16 } }}
          >
            <Flex gap={12} align="center">
              <Skeleton.Avatar active shape="square" size={48} />
              <Skeleton active title={{ width: '68%' }} paragraph={{ rows: 1, width: ['42%'] }} />
            </Flex>
            <Skeleton
              className="aaas-agent-skeleton-body"
              active
              title={false}
              paragraph={{ rows: 3, width: ['100%', '92%', '76%'] }}
            />
            <Skeleton active title={false} paragraph={{ rows: 1, width: ['48%'] }} />
          </Card>
        </Col>
      ))}
    </Row>
  );
}

function AgentCard({
  agent,
  onFavorite,
  onLaunch,
  onEdit
}: {
  agent: AaasAgent;
  onLaunch: (agent: AaasAgent) => void;
  onFavorite: (agent: AaasAgent) => void;
  onEdit: (agent: AaasAgent) => void;
}) {
  const Icon = agent.icon;
  const statusBadge = resolveStatusBadge(agent);
  const allPluginTags = agent.tags.filter(
    (tag) => !Object.values(agentListTagLabels).includes(tag) && tag !== '我的'
  );
  const pluginTags = allPluginTags.slice(0, 3);
  const extraPluginTags = allPluginTags.length - pluginTags.length;

  return (
    <Card
      className="aaas-agent-card"
      variant="outlined"
      styles={{ body: { padding: 0 } }}
      onClick={() => {
        onLaunch(agent);
      }}
    >
      <Button
        className={`aaas-favorite-button${agent.favorite ? ' aaas-favorite-button-active' : ''}`}
        type="text"
        size="small"
        aria-label={agent.favorite ? '取消收藏' : '收藏智能体'}
        aria-pressed={agent.favorite}
        icon={
          <Heart
            className="aaas-favorite-icon"
            size={16}
            strokeWidth={2}
            fill={agent.favorite ? 'currentColor' : 'none'}
          />
        }
        onClick={(event) => {
          event.stopPropagation();
          onFavorite(agent);
        }}
      />

      <div className="aaas-agent-card-inner">
        <Flex className="aaas-agent-head" gap={12} align="center">
          <Avatar
            className="aaas-agent-avatar"
            shape="square"
            size={48}
            src={agent.avatarUrl}
            icon={!agent.avatarUrl ? <Icon size={22} /> : undefined}
          />
          <div className="aaas-agent-copy">
            <Flex className="aaas-agent-title-row" gap={8} align="center">
              <Text className="aaas-agent-name" strong ellipsis={{ tooltip: agent.name }}>
                {agent.name}
              </Text>
              {statusBadge ? (
                <Tag
                  className={`aaas-agent-badge aaas-agent-badge-${statusBadge.tone}`}
                  variant="filled"
                >
                  {statusBadge.label}
                </Tag>
              ) : null}
            </Flex>
            {agent.subtitle ? (
              <Text
                className="aaas-agent-subtitle"
                type="secondary"
                ellipsis={{ tooltip: agent.subtitle }}
              >
                {agent.subtitle}
              </Text>
            ) : null}
          </div>
        </Flex>

        <div className="aaas-agent-body">
          <Paragraph
            className="aaas-agent-description"
            type="secondary"
            ellipsis={{ rows: 3, tooltip: agent.description }}
          >
            {agent.description || '暂无描述'}
          </Paragraph>
        </div>

        <div className="aaas-agent-tags" aria-label={`${agent.name}的插件标签`}>
          {pluginTags.map((tag) => (
            <Tag key={tag} className="aaas-plugin-tag" variant="filled">
              <span className="aaas-plugin-tag-label">{tag}</span>
            </Tag>
          ))}
          {extraPluginTags > 0 ? (
            <Tag className="aaas-plugin-tag aaas-plugin-tag-more" variant="filled">
              +{extraPluginTags}
            </Tag>
          ) : null}
        </div>

        <Flex className="aaas-agent-footer" justify="space-between" gap={12} align="center">
          <Text className="aaas-agent-usage" type="secondary">
            使用 {formatCompactNumber(agent.usage)} 次
          </Text>
          <Text
            className="aaas-agent-from"
            type="secondary"
            ellipsis={{ tooltip: agent.publisher || '平台' }}
          >
            来自: {agent.publisher || '平台'}
          </Text>
        </Flex>

        <div className="aaas-agent-actions">
          {agent.authoringId ? (
            <Button
              className="aaas-edit-button"
              icon={<Pencil size={14} />}
              onClick={(event) => {
                event.stopPropagation();
                onEdit(agent);
              }}
            >
              编辑
            </Button>
          ) : null}
          <Button
            className="aaas-launch-button"
            type="primary"
            icon={<Play size={14} />}
            onClick={(event) => {
              event.stopPropagation();
              onLaunch(agent);
            }}
          >
            立即体验
          </Button>
        </div>
      </div>
    </Card>
  );
}

function resolveStatusBadge(
  agent: AaasAgent
): { label: string; tone: 'official' | 'self' | 'mine' } | null {
  if (agent.listTags.includes('official')) return { label: '官方', tone: 'official' };
  if (agent.listTags.includes('selfBuilt')) return { label: '自研', tone: 'self' };
  if (agent.sourceLabel === '官方') return { label: '官方', tone: 'official' };
  if (agent.sourceLabel === '自研') return { label: '自研', tone: 'self' };
  if (agent.sourceLabel === '个人') return { label: '我的', tone: 'mine' };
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

function agentFromView(view: AaasAgentView, owned = false): AaasAgent {
  const profile = resolveAgentEffectiveProfile(view);
  const listTags = resolveListTags(view);
  return {
    id: view.id,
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
    favorite: Boolean(view.favorite),
    authoringId: owned ? view.agentDefinitionId?.trim() || undefined : undefined,
    launchMode: view.launchMode?.trim() || undefined,
    launchRoute: view.launchRoute?.trim() || undefined,
    runtimeProvider: view.runtimeProvider?.trim() || undefined,
    runtimeClass: view.runtimeClass?.trim() || undefined
  };
}

function resolveListTags(view: AaasAgentView): Exclude<AgentListTagId, 'all'>[] {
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
  view: AaasAgentView
): string {
  switch ((source ?? '').toLowerCase()) {
    case 'official':
      return '官方';
    case 'community':
      return '社区';
    case 'tenant_custom':
    case 'self_built':
    case 'selfbuilt':
      return view.listTags?.includes('mine') ? '个人' : '自研';
    default:
      break;
  }
  if (listTags.includes('official')) return '官方';
  if (view.listTags?.includes('mine')) return '个人';
  if (listTags.includes('selfBuilt')) return '自研';
  return '平台';
}

function isListTag(value: string): value is Exclude<AgentListTagId, 'all'> {
  return ['popular', 'official', 'selfBuilt'].includes(value);
}
