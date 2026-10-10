import {
  type ModelParameterValue,
  type PluginCombinationView,
  type RuntimeModeView
} from '@tlaic/shared/api';
import { apiGet } from '@tlaic/shared/api/client';
import type { ExecutionPluginCatalogItemView } from '@tlaic/shared/api/types';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import { useAgentCatalog, useRuntimeModes, useSelfExecutionModels } from '@tlaic/shared/hooks';
import { useQuery } from '@tanstack/react-query';
import {
  AgentInputComposer,
  removeComposerModeTags,
  type AgentInputComposerParticipant
} from '@tlaic/shared/ui';
import {
  Bell,
  BookOpen,
  ChevronRight,
  FileText,
  LayoutGrid,
  MessageSquare,
  Plug,
  Search,
  Settings2,
  Sparkles,
  type LucideIcon
} from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { applicationCatalog } from '../../shared/applications/catalog';
import { resolveModelParameterProfile } from '../../shared/modelParameters';
import { useDesktopStyle } from '../../shared/systemAppearance/preferences';
import { ApplicationGlyph as SharedApplicationGlyph } from '../../shared/ui/ApplicationGlyph';
import { useCollaborationDefaults } from '../pages/collaborationDefaults';
import type { ComposerLaunchOptions } from '../pages/composerLaunchOptions';
import { KnowledgeSourcePicker } from '../pages/knowledge/KnowledgeSourcePicker';
import { PluginCombinationModal } from '../pages/PluginCombinationModal';
import { submitSessionOneShot } from '../session/handoff';
import { listSessions } from '../session/sessionApi';
import SubmissionRecovery from '../session/SubmissionRecovery';
import { ApplicationIcon } from '../workspace/applications';
import './DesktopHome.css';
import { SystemOverview } from './SystemOverview';
import { WorkspaceSearch } from './WorkspaceSearch';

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
  const agents = useAgentCatalog(undefined, queryOptions);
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
    // Legacy collaboration defaults contain catalog IDs, not installed
    // capabilities. Direct sessions discover their tools through the runtime.
    collaborationPluginIds: [],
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
  const [dockHost, setDockHost] = useState<HTMLElement | null>(null);
  const [dockAccountHost, setDockAccountHost] = useState<HTMLElement | null>(null);
  const [dockOverlayHost, setDockOverlayHost] = useState<HTMLElement | null>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const composerDock = useRef<HTMLDivElement>(null);
  const composerScope = useId();
  const composerSequence = useRef(0);
  const mobile = style === 'ios' || style === 'android';
  const centered = !background && minimizedApplicationIds.length === 0;
  const recent = useQuery({
    queryKey: ['sessions', user?.tenantId, user?.id, 'desktop-recent'],
    queryFn: () => listSessions({ limit: 4 }),
    enabled: signedIn && centered,
    retry: false
  });
  const recentSessions = recent.data?.sessions.slice(0, 4) ?? [];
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
    if (mobile || centered) return;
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
  }, [mobile, composerHidden, centered]);
  const agentItems = agents.data ?? [];
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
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
    if (participants.length && pluginCombination.agentOverrides.length) {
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
      const selected = participants.length ? pluginCombination.collaborationPluginIds : [];
      const catalog = selected.length
        ? await apiGet<{ items: ExecutionPluginCatalogItemView[] }>('/api/v1/session-plugins')
        : { items: [] };
      const plugins = selected.map((id) => {
        const item = catalog.items.find((entry) => entry.id === id);
        if (!item?.selectable || !item.installationHandle || !item.installationControlVersion)
          throw new Error(`${item?.name ?? '所选插件'}当前不可用，请检查是否已启用。`);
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
      aria-label={signedIn ? '个人中心' : '登录 KeeCo'}
      onClick={() =>
        signedIn ? navigate(applicationCatalog.profile.href) : requestLogin('manual')
      }
    >
      {signedIn ? user?.name?.slice(0, 2) || '我' : '登录'}
    </button>
  );
  const desktopActions = (
    <div className="os-topbar-actions">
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
      aria-label={signedIn ? '个人中心' : '登录 KeeCo'}
      onClick={() =>
        signedIn ? navigate(applicationCatalog.profile.href) : requestLogin('manual')
      }
    >
      <SharedApplicationGlyph icon={applicationCatalog.profile.icon} size={24} />
      <span>{signedIn ? applicationCatalog.profile.name : '未登录'}</span>
    </button>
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
        </div>
      </header>
      <SubmissionRecovery
        submissionKey={signedIn && user?.id ? `${user.id}:new` : null}
        busy={sending}
        onAccepted={(_sessionId, originalText) => {
          setPrompt((current) => (current.trim() === originalText.trim() ? '' : current));
          setSendError(undefined);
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
    <main
      className={`os-desktop os-${style}${signedIn ? '' : ' os-desktop-guest'}${centered ? ' os-desktop-centered' : ''}`}
      data-os-style={style}
      aria-label={`${style} 桌面`}
    >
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
        {signedIn && !mobile && (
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
        {signedIn && style === 'windows' && (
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
        {signedIn && (
          <div className="os-desktop-grid" inert={background} aria-hidden={background}>
            {!mobile && windowCards}
          </div>
        )}
        <div ref={composerDock} className="os-desktop-compose-dock" hidden={composerHidden}>
          {sessionComposeCard}
          {signedIn && centered && (recentSessions.length > 0 || recent.error) && (
            <section className="os-recent-sessions" aria-label="最近会话">
              <h2>最近会话</h2>
              {recent.error && (
                <p className="os-recent-sessions-error" role="status">
                  暂时无法加载最近会话
                  <button type="button" onClick={() => void recent.refetch()}>
                    重试
                  </button>
                </p>
              )}
              <ul>
                {recentSessions.map((session) => (
                  <li key={session.id}>
                    <Link to={`/session/${encodeURIComponent(session.id)}`}>
                      <MessageSquare size={16} aria-hidden="true" />
                      <span className="os-recent-session-title">
                        {session.title.trim() || '未命名会话'}
                      </span>
                      {session.updatedAt && (
                        <time dateTime={session.updatedAt}>
                          {new Date(session.updatedAt).toLocaleDateString('zh-CN', {
                            month: 'numeric',
                            day: 'numeric'
                          })}
                        </time>
                      )}
                      <ChevronRight size={14} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
      {dockOverlayHost ? createPortal(searchPanel, dockOverlayHost) : searchPanel}
      {mobile && <MobileNavigation ios={style === 'ios'} />}
    </main>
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
