import { applicationCatalog } from '../../shared/applications/catalog';
import { ApplicationGlyph as SharedApplicationGlyph } from '../../shared/ui/ApplicationGlyph';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@tlaic/shared/api/client';
import type { ExecutionPluginCatalogItemView } from '@tlaic/shared/api/types';
import { listSessions } from '../session/sessionApi';
import { resolveModelParameterProfile } from '../../shared/modelParameters';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Bot,
  Brain,
  ChevronRight,
  Clock3,
  FileText,
  Folder,
  LayoutGrid,
  Maximize2,
  Plug,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Store,
  type LucideIcon
} from 'lucide-react';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import {
  useAaasAgents,
  useMatters,
  useRuntimeModes,
  useSelfExecutionModels
} from '@tlaic/shared/hooks';
import {
  AgentInputComposer,
  removeComposerModeTags,
  type AgentInputComposerParticipant
} from '@tlaic/shared/ui';
import {
  type ModelParameterValue,
  type PluginCombinationView,
  type RuntimeModeView
} from '@tlaic/shared/api';
import { useCollaborationDefaults } from '../pages/collaborationDefaults';
import SubmissionRecovery from '../session/SubmissionRecovery';
import { submitSessionOneShot } from '../session/handoff';
import type { ComposerLaunchOptions } from '../pages/composerLaunchOptions';
import { KnowledgeSourcePicker } from '../pages/knowledge/KnowledgeSourcePicker';
import { PluginCombinationModal } from '../pages/PluginCombinationModal';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { SystemCard } from '../../shared/ui/SystemCard';
import { WindowControls } from '../../shared/ui/WindowControls';
import { useDesktopStyle } from '../../shared/systemAppearance/preferences';
import './DesktopHome.css';
import { SystemOverview } from './SystemOverview';
import { ApplicationIcon } from '../workspace/applications';
import {
  CompactKnowledgePanel,
  CompactMemoryPanel,
  CompactAutomationPanel
} from '../workspace/ResourcePanels';
import { WorkspaceSearch } from './WorkspaceSearch';
import {
  FilesPanel,
  MarketPanel,
  type FilesSection,
  type MarketSection,
  filesPanelHref,
  marketPanelHref
} from '../workspace/WorkspaceAppPanels';
import { QueryMessage, WidgetResourceList } from '../workspace/WorkspacePanelPrimitives';

const apps = (['files', 'knowledge', 'memory', 'agents', 'automation', 'market'] as const).map(
  (id) => ({
    ...applicationCatalog[id],
    short: applicationCatalog[id].name,
    to: applicationCatalog[id].href,
    tone: 'neutral'
  })
);
const suggestions = [
  '帮我分析这个行业的最新趋势',
  '制定一个产品上线计划',
  '整理最近的会议纪要',
  '生成一份研究报告',
  '对比几个竞品的优缺点',
  '帮我安排下周的任务'
];
const capabilities = [
  {
    title: '深度研究',
    description: '从问题出发，探索新的可能',
    icon: Search,
    tone: 'blue',
    prompt: '我想开展一项深度研究，请先帮我明确研究目标与范围。'
  },
  {
    title: '创建文档',
    description: '把想法整理为清晰的表达',
    icon: FileText,
    tone: 'violet',
    prompt: '我想创建一份文档，请先和我确认内容与格式。'
  },
  {
    title: '分析数据',
    description: '理解信息，发现关键洞察',
    icon: LayoutGrid,
    tone: 'green',
    prompt: '我想分析一组数据，请先告诉我需要提供哪些材料。'
  },
  {
    title: '生成方案',
    description: '让每个想法，都更进一步',
    icon: Sparkles,
    tone: 'pink',
    prompt: '帮我制定一份可执行的方案，请先了解我的目标和约束。'
  }
];

function AppIcon({ icon, tone: _tone }: { icon: LucideIcon; tone?: string }) {
  return <ApplicationIcon index={0} icon={icon} className="os-app-icon" />;
}

const DesktopWidgets = createContext<{
  dismissed: string[];
  dismiss: (title: string) => void;
  foreground?: string;
  activate: (title: string) => void;
}>({
  dismissed: [],
  dismiss: () => undefined,
  activate: () => undefined
});

function WindowCard({
  title,
  icon: Icon,
  children,
  className = '',
  to,
  window = false
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
  to: string;
  window?: boolean;
}) {
  const { style } = useDesktopStyle();
  const widgets = useContext(DesktopWidgets);
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  if (widgets.dismissed.includes(title)) return null;
  const desktop = style === 'macos' || style === 'windows';
  const controls = (
    <WindowControls
      style={style}
      closeLabel={`关闭${title}卡片`}
      minimizeLabel={`${collapsed ? '展开' : '收起'}${title}卡片`}
      maximizeLabel={`打开${title}窗口`}
      collapsed={collapsed}
      onClose={() => widgets.dismiss(title)}
      onMinimize={() => setCollapsed(!collapsed)}
      onMaximize={() => navigate(to, { state: { desktopWindowMaximized: true } })}
    />
  );
  return (
    <SystemCard
      title={title}
      icon={<AppIcon icon={Icon} />}
      className={`os-card ${className}${window ? ' os-window' : ''}${collapsed ? ' is-collapsed' : ''}`}
      headerStart={style === 'macos' ? controls : undefined}
      headingClassName="os-card-heading"
      bodyClassName="os-card-content"
      data-foreground={widgets.foreground === title || undefined}
      onPointerDownCapture={() => widgets.activate(title)}
      onFocusCapture={() => widgets.activate(title)}
      action={
        style === 'web' ? (
          <>
            <Link
              to={to}
              state={{ desktopWindowMaximized: true }}
              aria-label={`查看更多${title}`}
              className="os-card-open"
            >
              查看更多 <ChevronRight size={14} />
            </Link>
            {controls}
          </>
        ) : style === 'windows' ? (
          controls
        ) : !desktop ? (
          <Link to={to} aria-label={`打开${title}`} className="os-card-open">
            {window ? <Maximize2 size={13} /> : <ChevronRight size={16} />}
          </Link>
        ) : undefined
      }
    >
      {children}
    </SystemCard>
  );
}

function ClockWidget({ now }: { now: Date }) {
  return (
    <section className="os-card os-clock" aria-label="日期与时间">
      <div>
        <span>
          {now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}
        </span>
        <time dateTime={now.toISOString()}>
          {now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
        </time>
        <small>保持好奇，奔赴更大的世界</small>
      </div>
    </section>
  );
}

function Launcher({ className = '', onMore }: { className?: string; onMore?: () => void }) {
  return (
    <nav className={`os-launcher ${className}`} aria-label="桌面应用">
      {apps.map((app) => (
        <Link to={app.to} key={app.name}>
          <AppIcon icon={app.icon} tone={app.tone} />
          <span>
            <strong>{app.name}</strong>
            <small>{app.description}</small>
          </span>
          <ChevronRight className="os-launcher-chevron" size={15} />
        </Link>
      ))}
      {onMore && (
        <button className="os-launcher-more" onClick={onMore}>
          <AppIcon icon={applicationCatalog.applications.icon} />
          <span>
            <strong>{applicationCatalog.applications.name}</strong>
            <small>全部应用与资源</small>
          </span>
        </button>
      )}
    </nav>
  );
}

export default function DesktopHome({
  background = false,
  docked = false,
  composerHidden = false,
  minimizedApplicationIds = [],
  windowCards
}: {
  background?: boolean;
  docked?: boolean;
  composerHidden?: boolean;
  minimizedApplicationIds?: string[];
  windowCards?: ReactNode;
}) {
  const { style } = useDesktopStyle();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const signedIn = status === 'authenticated';
  const queryOptions = { enabled: signedIn, retry: false };
  const [filesSection, setFilesSection] = useState<FilesSection>('self');
  const [filesLocation, setFilesLocation] = useState(filesPanelHref('self'));
  const filesTarget = filesSection === 'self' ? filesLocation : filesPanelHref(filesSection);
  const [marketSection, setMarketSection] = useState<MarketSection>('explore');
  const marketTarget = marketPanelHref(marketSection);
  const [knowledgeLocation, setKnowledgeLocation] = useState('/knowledge?scope=self');
  const [memoryLocation, setMemoryLocation] = useState('/memory/personal');
  const [automationLocation, setAutomationLocation] = useState('/automations');
  const tasks = useMatters({ limit: 5, relationship: 'all', state: 'active' }, queryOptions);

  const agents = useAaasAgents(undefined, queryOptions);
  const recent = useQuery({
    queryKey: ['sessions', user?.tenantId, user?.id, 'desktop'],
    queryFn: () => listSessions({ limit: 4 }),
    ...queryOptions
  });
  const models = useSelfExecutionModels({ enabled: signedIn, includePersonalProviders: true });
  const runtimeModes = useRuntimeModes(signedIn);
  const [defaults] = useCollaborationDefaults();
  const [composerOptions, setComposerOptions] = useState<Partial<ComposerLaunchOptions>>({});
  const permission = composerOptions.permission ?? defaults.permission;
  const modelId = composerOptions.modelId ?? defaults.modelId;
  const thinking = composerOptions.thinking ?? defaults.thinking;
  const speed = composerOptions.speed ?? defaults.speed;
  const [modelParameters, setModelParameters] = useState<Record<string, ModelParameterValue>>({});
  const [runtimeMode, setRuntimeMode] = useState<RuntimeModeView>();
  const [knowledgeIds, setKnowledgeIds] = useState<string[]>([]);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [pluginSelection, setPluginSelection] = useState<PluginCombinationView>();
  const pluginCombination = pluginSelection ?? {
    collaborationPluginIds: defaults.pluginIds,
    agentOverrides: []
  };
  const [capabilityMode, setCapabilityMode] = useState<'auto' | 'manual'>('auto');
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const [prompt, setPrompt] = useState('');
  const [sendError, setSendError] = useState<string>();
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<{ id: string; file: File }[]>([]);
  const [participants, setParticipants] = useState<AgentInputComposerParticipant[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [foreground, setForeground] = useState<string>();
  const [dockHost, setDockHost] = useState<HTMLElement | null>(null);
  const [dockAccountHost, setDockAccountHost] = useState<HTMLElement | null>(null);
  const [dockOverlayHost, setDockOverlayHost] = useState<HTMLElement | null>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const composerDock = useRef<HTMLDivElement>(null);
  const composerScope = useId();
  const composerSequence = useRef(0);
  const mobile = style === 'ios' || style === 'android';
  useEffect(() => {
    if (mobile) {
      setDockHost(null);
      setDockAccountHost(null);
      setDockOverlayHost(null);
      return;
    }
    const connectDock = () => {
      setDockHost(document.getElementById('keeco-desktop-dock-actions'));
      setDockAccountHost(document.getElementById('keeco-desktop-dock-account'));
      setDockOverlayHost(document.getElementById('keeco-desktop-dock-overlays'));
    };
    connectDock();
    // The parent subscribes to the viewport too. Reconnect after its dock has
    // mounted when resizing from a phone layout back to a desktop layout.
    const frame = requestAnimationFrame(connectDock);
    return () => cancelAnimationFrame(frame);
  }, [mobile]);
  useEffect(() => {
    if (mobile) return;
    const dock = composerDock.current;
    const workspace = dock?.closest<HTMLElement>('.desktop-workspace');
    if (!dock || !workspace) return;
    const updateReservedSpace = () => {
      const dockRect = dock.getBoundingClientRect();
      if (!dockRect.height) return;
      const reserved = workspace.getBoundingClientRect().bottom - dockRect.top + 16;
      workspace.style.setProperty('--desktop-composer-reserved', `${Math.ceil(reserved)}px`);
    };
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateReservedSpace);
    observer?.observe(dock);
    observer?.observe(workspace);
    window.addEventListener('resize', updateReservedSpace);
    updateReservedSpace();
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateReservedSpace);
      workspace.style.removeProperty('--desktop-composer-reserved');
    };
  }, [mobile, composerHidden]);
  const taskItems = tasks.data?.data ?? [];
  const agentItems = agents.data ?? [];
  const recentItems = recent.data?.sessions ?? [];
  const recentRows = recentItems.map((item) => ({
    id: item.id,
    title: item.title || '未命名会话',
    to: `/session/${encodeURIComponent(item.id)}`
  }));
  const workTarget = recentRows[0]?.to ?? '/session';
  const hasContent = (count: number, query: { isLoading: boolean; error: unknown }) =>
    signedIn && (count > 0 || query.isLoading || Boolean(query.error));
  const showTasks = hasContent(taskItems.length, tasks);
  const showAgents = hasContent(agentItems.length, agents);
  const showRecent = hasContent(recentItems.length, recent);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);

  function closeSearch() {
    setSearchOpen(false);
    searchButton.current?.focus();
  }

  function nextComposerKey(kind: 'launch' | 'file') {
    return `local:desktop:${composerScope}:${kind}:${++composerSequence.current}`;
  }

  async function startConversation(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!signedIn) {
      requestLogin('manual');
      return;
    }
    if (sendingRef.current) return;
    if (pluginCombination.agentOverrides.length) {
      // Structural, not pending work: an installed agent's publication owns
      // its plugin set, so per-agent plugin overrides cannot apply — the
      // server refuses them for agent-bound runs by design. Session-level
      // plugins still ride the mainline. Never silently dropped.
      setSendError(
        '所选智能体的插件集由其发布自带，暂不支持逐智能体插件调整；会话级插件仍会生效。草稿和选项会保留。'
      );
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setSendError(undefined);
    try {
      const selected = pluginCombination.collaborationPluginIds;
      const catalog = selected.length
        ? await apiGet<{ items: ExecutionPluginCatalogItemView[] }>('/api/v1/session-plugins')
        : { items: [] };
      const plugins = selected.map((id) => {
        const item = catalog.items.find((entry) => entry.id === id);
        if (!item?.selectable || !item.installationHandle || !item.installationControlVersion)
          throw new Error('所选插件已变更或不可用，请重新选择。');
        return {
          installationId: item.installationHandle,
          controlVersion: item.installationControlVersion,
          operations: item.abilities.map((ability) => ability.id)
        };
      });
      const selectedModel = models.data?.find(
        (model) => (model.modelCatalogId || model.modelId) === modelId
      );
      const controls = new Set(
        resolveModelParameterProfile(
          selectedModel?.protocolCapabilities,
          selectedModel?.nativeProtocols
        )?.controls.map((control) => control.id) ?? []
      );
      // Match the Session composer: UI defaults are not valid for every provider.
      // Automatic selection leaves provider-specific parameters to the server.
      const handoff = await submitSessionOneShot(trimmed, {
        ...(user?.id ? { userId: user.id } : {}),
        ...(modelId !== 'auto' ? { modelId } : {}),
        files: files.map((item) => item.file),
        plugins,
        // G1: one agent = the direct mainline binding; several = one
        // delegation child per agent under this input's mainline run.
        ...(participants.length === 1 ? { agentId: participants[0]!.id } : {}),
        ...(participants.length > 1
          ? { agents: participants.map(({ id }) => ({ agentId: id })) }
          : {}),
        ...(knowledgeIds.length ? { knowledgeBaseIds: knowledgeIds } : {}),
        ...(runtimeMode
          ? { runtimeMode: { id: runtimeMode.id, revision: runtimeMode.revision } }
          : {}),
        executionOptions: {
          approvalMode: permission,
          ...(participants.length === 1
            ? {}
            : {
                ...(controls.has('reasoning.effort') ? { thinkingEffort: thinking } : {}),
                ...(controls.has('execution.speed') ? { speedPreference: speed } : {}),
                modelParameters: Object.fromEntries(
                  Object.entries(modelParameters).filter(([id]) => controls.has(id))
                )
              })
        }
      });
      if (!handoff.ok || !handoff.sessionId) {
        setSendError(
          handoff.recoverySessionId ? undefined : (handoff.error ?? '发送失败，请重试。')
        );
        return;
      }
      setPrompt((current) => (current.trim() === trimmed ? '' : current));
      const sent = new Set(files.map((item) => item.file));
      setFiles((current) => current.filter((item) => !sent.has(item.file)));
      setPluginSelection(undefined);
      setParticipants([]);
      setKnowledgeIds([]);
      setRuntimeMode(undefined);
      navigate(`/session/${handoff.sessionId}`);
      void recent.refetch();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : '发送失败，请稍后重试。');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function preparePrompt(text: string) {
    setPrompt(text);
    composer.current?.focus();
  }
  const account = (
    <button
      className="os-account"
      aria-label={signedIn ? '我的账户' : '登录 KeeCo'}
      onClick={() => (signedIn ? navigate('/settings?section=account') : requestLogin('manual'))}
    >
      {signedIn ? user?.name?.slice(0, 2) || '我' : '登录'}
    </button>
  );
  const desktopActions = (
    <div className="os-topbar-actions">
      {dismissed.length > 0 && (
        <button aria-label="恢复桌面卡片" title="恢复桌面卡片" onClick={() => setDismissed([])}>
          <RotateCcw size={18} />
        </button>
      )}
      <button
        ref={searchButton}
        aria-label="搜索工作空间"
        aria-expanded={searchOpen}
        onClick={() => {
          setSearchOpen(true);
        }}
      >
        <Search size={19} />
      </button>
      <Link to="/notifications" aria-label="通知中心">
        <Bell size={19} />
      </Link>
      <Link to="/settings?section=appearance" aria-label="系统设置">
        <Settings2 size={19} />
      </Link>
      <button
        aria-label={applicationCatalog.applications.name}
        title={applicationCatalog.applications.name}
        onClick={() => navigate('/applications')}
      >
        <SharedApplicationGlyph icon={applicationCatalog.applications.icon} size={19} />
      </button>
      {account}
    </div>
  );
  const dockActions = (
    <div className="os-topbar-actions">
      <button
        ref={searchButton}
        aria-label="搜索工作空间"
        aria-expanded={searchOpen}
        onClick={() => {
          setSearchOpen(true);
        }}
      >
        <ApplicationIcon index={6} icon={Search} tone="slate" />
        <span>搜索</span>
      </button>
      <Link to="/notifications" aria-label="通知中心">
        <ApplicationIcon index={6} icon={Bell} tone="slate" />
        <span>{applicationCatalog.notifications.name}</span>
      </Link>
    </div>
  );
  const dockAccount = (
    <button
      aria-label={signedIn ? '我的账户' : '登录 KeeCo'}
      onClick={() => (signedIn ? navigate('/settings?section=account') : requestLogin('manual'))}
    >
      <SharedApplicationGlyph icon={applicationCatalog.profile.icon} size={24} />
      <span>{applicationCatalog.profile.name}</span>
    </button>
  );

  const taskCard = (
    <WindowCard
      title={applicationCatalog.automation.name}
      icon={applicationCatalog.automation.icon}
      to={automationLocation}
      className="os-tasks os-resource-card"
      window
    >
      <CompactAutomationPanel onLocationChange={setAutomationLocation} />
    </WindowCard>
  );
  const knowledgeCard = (
    <WindowCard
      title={applicationCatalog.knowledge.name}
      icon={BookOpen}
      to={knowledgeLocation}
      className="os-knowledge os-resource-card"
      window
    >
      <CompactKnowledgePanel onLocationChange={setKnowledgeLocation} />
    </WindowCard>
  );
  const memoryCard = (
    <WindowCard
      title={applicationCatalog.memory.name}
      icon={Brain}
      to={memoryLocation}
      className="os-memory os-resource-card"
      window
    >
      <CompactMemoryPanel onLocationChange={setMemoryLocation} />
    </WindowCard>
  );
  const recentCard = (
    <WindowCard title="最近进展" icon={Clock3} to="/matters" className="os-recent">
      <QueryMessage
        signedIn={signedIn}
        loading={recent.isLoading}
        error={recent.error}
        empty="在这里继续之前的会话"
        count={recentItems.length}
        retry={recent.refetch}
      >
        <ul className="os-row-list">
          {recentItems.map((item) => (
            <li key={item.id}>
              <Link to={`/session/${encodeURIComponent(item.id)}`}>
                <AppIcon icon={FileText} tone="blue" />
                <span>
                  <strong>{item.title || '未命名会话'}</strong>
                  <small>继续会话</small>
                </span>
                <ChevronRight size={14} />
              </Link>
            </li>
          ))}
        </ul>
      </QueryMessage>
    </WindowCard>
  );
  const agentsCard = (
    <WindowCard
      title={applicationCatalog.agents.name}
      icon={Bot}
      to="/market/agents"
      className="os-agents"
      window
    >
      <div className="os-card-tabs tm-option-switch">
        <span>我的智能体</span>
        <Link to="/market/agents">发现更多</Link>
      </div>
      <QueryMessage
        signedIn={signedIn}
        loading={agents.isLoading}
        error={agents.error}
        empty="找到与你并肩工作的智能体"
        count={agentItems.length}
        retry={agents.refetch}
      >
        <div className="os-agent-grid">
          {agentItems.slice(0, 6).map((agent, index) => (
            <Link key={agent.id} to="/session" state={agentMentionNavigationState(agent)}>
              <AppIcon icon={Bot} tone={index % 2 ? 'violet' : 'cyan'} />
              <span>
                <strong>{agent.name}</strong>
                <small>{agent.subtitle || agent.description || '与你一起，推进工作'}</small>
              </span>
            </Link>
          ))}
        </div>
      </QueryMessage>
      <Link to="/market/agents" className="os-card-footer">
        <span>浏览智能体</span>
        <ArrowRight size={14} />
      </Link>
    </WindowCard>
  );
  const marketCard = (
    <WindowCard
      title={applicationCatalog.market.name}
      icon={Store}
      to={marketTarget}
      className="os-market"
    >
      <MarketPanel section={marketSection} onChange={setMarketSection} />
    </WindowCard>
  );
  const filesCard = (
    <WindowCard
      title={applicationCatalog.files.name}
      icon={Folder}
      to={filesTarget}
      className="os-files"
      window
    >
      <FilesPanel
        section={filesSection}
        onChange={setFilesSection}
        onLocationChange={setFilesLocation}
      />
    </WindowCard>
  );
  const sessionComposeCard = (
    <section className="os-card os-session-compose" aria-label="向 KeeCo 发消息">
      <header className="os-session-compose-heading">
        <ApplicationIcon index={7} className="os-orb" />
        <div>
          <h1>
            {mobile ? (
              '今天，想做点什么？'
            ) : (
              <>
                和 KeeCo 一起，
                <br />
                让想法变成成果<span className="os-caret"> |</span>
              </>
            )}
          </h1>
          <p>{mobile ? '一个想法，就是新的开始。' : '搜索、分析、创作、规划，让工作向前一步。'}</p>
        </div>
      </header>
      <SubmissionRecovery
        submissionKey={signedIn && user?.id ? `${user.id}:new` : null}
        busy={sending}
        onAccepted={(_sessionId, originalText) => {
          setPrompt((current) => (current.trim() === originalText.trim() ? '' : current));
          setSendError(undefined);
          void recent.refetch();
        }}
      />
      <AgentInputComposer
        className="os-home-composer"
        actionLayout="single"
        inputRef={composer}
        inputAriaLabel="桌面消息输入"
        headerActions={
          sendError ? (
            <p role="alert" style={{ margin: 0, fontSize: 12, color: '#b33b46' }}>
              {sendError}
            </p>
          ) : undefined
        }
        value={prompt}
        onValueChange={setPrompt}
        onSubmit={() => startConversation(prompt)}
        placeholder={
          mobile
            ? '告诉 KeeCo，你想做什么…'
            : style === 'macos'
              ? '告诉 KeeCo 你想做什么…'
              : '有什么想法？尽管问我…'
        }
        features={{
          files: true,
          agents: true,
          voice: signedIn
        }}
        permission={permission}
        onPermissionChange={(value) =>
          setComposerOptions((current) => ({ ...current, permission: value }))
        }
        onOpenPermissionDocs={() => window.open('/docs/', '_blank', 'noopener,noreferrer')}
        models={models.data ?? []}
        modelProviders={models.providers}
        modelProvidersError={models.providersError}
        onModelProvidersReload={models.reloadProviders}
        onModelProviderSelect={models.loadProviderModels}
        modelsLoading={models.isLoading}
        modelsError={signedIn && models.error ? '模型列表加载失败，请重试。' : undefined}
        onModelsReload={() => {
          if (signedIn) void models.refetch();
          else requestLogin('manual');
        }}
        modelId={signedIn ? modelId : 'auto'}
        onModelChange={(value) => {
          setComposerOptions((current) => ({ ...current, modelId: value }));
          setModelParameters({});
        }}
        thinking={thinking}
        onThinkingChange={(value) =>
          setComposerOptions((current) => ({ ...current, thinking: value }))
        }
        speed={speed}
        onSpeedChange={(value) => setComposerOptions((current) => ({ ...current, speed: value }))}
        modelParameters={modelParameters}
        onModelParameterChange={(id, value) =>
          setModelParameters((current) => ({ ...current, [id]: value }))
        }
        runtimeModes={{
          catalog: runtimeModes.data,
          selected: runtimeMode,
          loading: runtimeModes.isLoading,
          error: !signedIn
            ? '登录后可选择执行机制'
            : runtimeModes.error
              ? '执行机制加载失败，请重试'
              : undefined,
          onSelect: setRuntimeMode,
          onReset: () => {
            setRuntimeMode(undefined);
            setPrompt(removeComposerModeTags);
          },
          onReload: () => void runtimeModes.refetch()
        }}
        leadingChrome={
          knowledgeOpen || knowledgeIds.length > 0 ? (
            <KnowledgeSourcePicker
              value={knowledgeIds}
              onChange={setKnowledgeIds}
              open={knowledgeOpen}
              onOpenChange={setKnowledgeOpen}
              disabled={!signedIn}
            />
          ) : undefined
        }
        extensionActions={[
          ...(mobile
            ? [
                {
                  id: 'plugins',
                  label: '工具',
                  description: '选择本次会话使用的插件',
                  icon: Plug,
                  onSelect: () => (signedIn ? setPluginsOpen(true) : requestLogin('manual'))
                }
              ]
            : []),
          {
            id: 'knowledge',
            label: '知识库',
            description: '指定知识来源，未选择时由 AI 按需检索',
            icon: BookOpen,
            onSelect: () => (signedIn ? setKnowledgeOpen(true) : requestLogin('manual'))
          }
        ]}
        pluginControl={
          mobile
            ? undefined
            : {
                count: pluginCombination.collaborationPluginIds.length,
                label: capabilityMode === 'auto' ? '按需调用' : '插件',
                detail: '选择本次会话使用的插件',
                onOpen: () => (signedIn ? setPluginsOpen(true) : requestLogin('manual'))
              }
        }
        agentsLoading={agents.isLoading}
        agents={agentItems}
        selectedParticipants={participants}
        onSelectedParticipantsChange={setParticipants}
        attachments={files.map(({ id, file }) => ({
          localId: id,
          name: file.name,
          mediaType: file.type,
          sizeBytes: file.size,
          state: 'ready' as const
        }))}
        onFilesSelected={(selected) =>
          setFiles((current) => [
            ...current,
            ...selected.map((file) => ({ id: nextComposerKey('file'), file }))
          ])
        }
        onAttachmentRemove={(id) => setFiles((current) => current.filter((item) => item.id !== id))}
        submitLabel="发送"
        submitPending={sending}
        submitDisabled={!prompt.trim() || sending}
      />
      {pluginsOpen && (
        <PluginCombinationModal
          title="本次会话的插件"
          open
          directCollaboration={!participants.length}
          capabilityMode={capabilityMode}
          onCapabilityModeChange={setCapabilityMode}
          combination={pluginCombination}
          agents={participants.map(({ id, name }) => ({ id, name }))}
          onChange={setPluginSelection}
          onClose={() => setPluginsOpen(false)}
        />
      )}
      <div className="os-capabilities">
        {capabilities.map((item) => (
          <button key={item.title} onClick={() => preparePrompt(item.prompt)}>
            <item.icon size={15} />
            {item.title}
          </button>
        ))}
      </div>
      <div className="os-suggestions">
        <span>
          <Sparkles size={13} />
          你可以试试
        </span>
        <div>
          {suggestions.map((text) => (
            <button key={text} onClick={() => preparePrompt(text)}>
              {text}
            </button>
          ))}
        </div>
      </div>
    </section>
  );

  const workspacePreview = (
    <WindowCard
      title="最近工作"
      icon={Sparkles}
      to={workTarget}
      className="os-workspace-preview"
      window
    >
      <div className="os-workspace-preview-body">
        <div className="os-workspace-collaborations" role="region" aria-label="最近会话">
          <WidgetResourceList
            signedIn={signedIn}
            query={recent}
            items={recentRows}
            empty="从一个目标开始，成果会在这里积累"
          />
        </div>
        <Link className="os-workspace-start" to="/session">
          新建会话
          <ArrowRight size={16} />
        </Link>
      </div>
    </WindowCard>
  );

  const searchPanel = (
    <WorkspaceSearch
      open={searchOpen}
      signedIn={signedIn}
      onClose={closeSearch}
      onLogin={() => {
        closeSearch();
        requestLogin('manual');
      }}
      onAsk={(text) => {
        closeSearch();
        preparePrompt(text);
      }}
    />
  );

  return (
    <DesktopWidgets.Provider
      value={{
        dismissed,
        dismiss: (title) => setDismissed((items) => [...items, title]),
        foreground,
        activate: setForeground
      }}
    >
      <main className={`os-desktop os-${style}`} data-os-style={style} aria-label={`${style} 桌面`}>
        <header className="os-topbar" inert={background && mobile}>
          <Link to="/" className="os-brand" aria-label="KeeCo 首页">
            <img src="/logo.svg" alt="KeeCo" />
          </Link>
          {!mobile && (
            <div className="os-desktop-header-widgets" inert={background} aria-hidden={background}>
              <div className="os-header-runtime">
                <SystemOverview signedIn={signedIn} />
                <ClockWidget now={now} />
              </div>
            </div>
          )}
          {dockHost ? createPortal(dockActions, dockHost) : (mobile || !docked) && desktopActions}
          {dockAccountHost && createPortal(dockAccount, dockAccountHost)}
        </header>
        <div className="os-desktop-content">
          {!mobile && (
            <div className="os-greeting">
              <div>
                <p>一起，共赴山海</p>
                <span>
                  A More Open World
                  <br />
                  With AI.
                </span>
              </div>
            </div>
          )}
          {style === 'windows' && (
            <nav className="os-desktop-shortcuts" aria-label="桌面快捷方式">
              {apps
                .filter((_, i) => [0, 1, 2, 5].includes(i))
                .map((app) => (
                  <Link key={app.name} to={app.to}>
                    <AppIcon icon={app.icon} tone={app.tone} />
                    <span>{app.name}</span>
                  </Link>
                ))}
              <Link to="/settings?section=appearance">
                <AppIcon icon={Settings2} tone="slate" />
                <span>系统设置</span>
              </Link>
              <Link to="/applications">
                <AppIcon icon={applicationCatalog.applications.icon} />
                <span>{applicationCatalog.applications.name}</span>
              </Link>
            </nav>
          )}
          <div className="os-desktop-grid" inert={background} aria-hidden={background}>
            {!mobile && windowCards}
            {!mobile ? (
              <>
                {!minimizedApplicationIds.includes('files') && filesCard}
                {!minimizedApplicationIds.includes('automation') && taskCard}
                {showRecent && !minimizedApplicationIds.includes('session') && workspacePreview}
                {!minimizedApplicationIds.includes('knowledge') && knowledgeCard}
                {!minimizedApplicationIds.includes('market') && marketCard}
                {!minimizedApplicationIds.includes('memory') && memoryCard}
              </>
            ) : (
              <>
                {sessionComposeCard}
                <section className="os-mobile-apps" aria-label="常用应用">
                  <header>
                    <h2>常用应用</h2>
                    <Link to="/applications">
                      查看全部 <ArrowRight size={14} />
                    </Link>
                  </header>
                  <Launcher onMore={() => navigate('/applications')} />
                </section>
                {showTasks && !minimizedApplicationIds.includes('automation') && taskCard}
                {showRecent && recentCard}
                {style === 'android' && showAgents && agentsCard}
                {!minimizedApplicationIds.includes('market') && marketCard}
              </>
            )}
          </div>
          {!mobile && (
            <div ref={composerDock} className="os-desktop-compose-dock" hidden={composerHidden}>
              {sessionComposeCard}
            </div>
          )}
        </div>
        {dockOverlayHost ? createPortal(searchPanel, dockOverlayHost) : searchPanel}
        {mobile && <MobileNavigation ios={style === 'ios'} />}
      </main>
    </DesktopWidgets.Provider>
  );
}

function MobileNavigation({ ios }: { ios: boolean }) {
  return (
    <nav aria-label="应用底部导航" className="os-mobile-navigation">
      <Link to="/" aria-current="page">
        <SharedApplicationGlyph icon={applicationCatalog.desktop.icon} size={22} />
        <span>{applicationCatalog.desktop.name}</span>
      </Link>
      {apps
        .filter((_, i) => [0, ios ? 1 : 3, 4, 5].includes(i))
        .map((app) => (
          <Link key={app.name} to={app.to}>
            <SharedApplicationGlyph icon={app.icon} size={22} />
            <span>{app.short}</span>
          </Link>
        ))}
    </nav>
  );
}
