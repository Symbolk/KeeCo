import { useUserDefaultModel } from '../../shared/hooks/useUserDefaultModel';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useSessionPlugins } from '../../shared/hooks/useSessionPlugins';
import type { SessionPluginSelection } from '@keeco/contracts';
import { type ModelParameterValue, type RuntimeModeView } from '@keeco/shared/api';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { useAgentCatalog, useRuntimeModes, useSelfExecutionModels } from '@keeco/shared/hooks';
import { useQuery } from '@tanstack/react-query';
import {
  AgentInputComposer,
  removeComposerModeTags,
  type AgentInputComposerParticipant
} from '@keeco/components/advanced';
import {
  Bell,
  BookOpen,
  ChevronRight,
  Heart,
  MessageSquare,
  Search,
  Settings2,
  type LucideIcon
} from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { applicationCatalog } from '../../shared/applications/catalog';
import { resolveModelParameterProfile } from '../../shared/modelParameters';
import { useDesktopStyle } from '../../shared/systemAppearance/preferences';
import { ApplicationGlyph as SharedApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { useUserTaskDefaults } from '../pages/userTaskDefaults';
import type { ComposerLaunchOptions } from '../pages/composerLaunchOptions';
import { KnowledgeSourcePicker } from '../pages/knowledge/KnowledgeSourcePicker';
import { submitSessionOneShot } from '../session/handoff';
import { listSessions } from '../session/sessionApi';
import SubmissionRecovery from '../session/SubmissionRecovery';
import { ApplicationIcon } from '../workspace/applications';
import './DesktopHome.css';
import { SystemOverview } from './SystemOverview';
import { WorkspaceSearch } from './WorkspaceSearch';
import '../session/personalCompanion.css';
import { SessionRecommendations } from '../session/SessionRecommendations';
import { HomeOverview } from './HomeOverview';
import './HomeOverview.css';

const apps = (
  ['files', 'knowledge', 'memory', 'highlights', 'agents', 'automation', 'market'] as const
).map((id) => ({
  ...applicationCatalog[id],
  short: applicationCatalog[id].name,
  to: applicationCatalog[id].href,
  tone: 'neutral'
}));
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
  unified = false,
  background = false,
  docked = false,
  composerHidden = false,
  minimizedApplicationIds = [],
  windowCards
}: {
  unified?: boolean;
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
  const defaultModel = useUserDefaultModel();
  const queryOptions = { enabled: signedIn, retry: false };
  const agents = useAgentCatalog(undefined, queryOptions);
  const runtimeModes = useRuntimeModes(signedIn);
  const [defaults] = useUserTaskDefaults();
  const [composerOptions, setComposerOptions] = useState<Partial<ComposerLaunchOptions>>({});
  const permission = composerOptions.permission ?? defaults.permission;
  const modelId = composerOptions.modelId ?? 'auto';
  const models = useSelfExecutionModels({
    enabled: signedIn,
    includePersonalProviders: true,
    scopeKey: user?.accountId,
    selectedModelId:
      modelId === 'auto' ? (defaultModel.data?.effectiveModelId ?? undefined) : modelId
  });
  const thinking = composerOptions.thinking ?? defaults.thinking;
  const speed = composerOptions.speed ?? defaults.speed;
  const [modelParameters, setModelParameters] = useState<Record<string, ModelParameterValue>>({});
  const [runtimeMode, setRuntimeMode] = useState<RuntimeModeView>();
  const [knowledgeIds, setKnowledgeIds] = useState<string[]>([]);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [selectedPlugins, setSelectedPlugins] = useState<SessionPluginSelection[]>([]);
  const sessionPlugins = useSessionPlugins(selectedPlugins, setSelectedPlugins);
  const navigate = useNavigate();
  const location = useLocation();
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
  const homeFileInput = useRef<HTMLInputElement>(null);
  const composerDock = useRef<HTMLDivElement>(null);
  const composerScope = useId();
  const composerSequence = useRef(0);
  useEffect(() => {
    if (!unified || !location.state?.newConversation || sendingRef.current) return;
    setPrompt('');
    setFiles([]);
    setParticipants([]);
    setKnowledgeIds([]);
    setSendError(undefined);
    composer.current?.focus();
  }, [unified, location.key, location.state]);
  const mobile = style === 'ios' || style === 'android';
  const centered = !background && minimizedApplicationIds.length === 0;
  const recent = useQuery({
    queryKey: ['sessions', user?.tenantId, user?.id, 'desktop-recent'],
    queryFn: () => listSessions({ limit: unified ? 12 : 5 }),
    enabled: signedIn && centered,
    retry: false
  });
  const recentSessions =
    recent.data?.sessions
      .filter((session) => !session.personalCompanion)
      .slice(0, unified ? 12 : 4) ?? [];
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
  }, [mobile, composerHidden, centered]);
  const agentItems = agents.data ?? [];
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (unified) return;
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
  }, [unified]);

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
    if (sessionPlugins.drift) {
      setSendError('所选插件已不可用，请检查配置或移除。');
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setSendError(undefined);
    try {
      const plugins = sessionPlugins.current;
      const selectedModel = models.data?.find(
        (model) =>
          (model.modelCatalogId || model.modelId) ===
          (modelId === 'auto' ? defaultModel.data?.effectiveModelId : modelId)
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
        // A single installed agent owns its published model selection, just
        // as it does in SessionComposerAdapter. Defaults apply to the main
        // assistant only (including the coordinator for several agents).
        ...(participants.length !== 1 && modelId !== 'auto' ? { modelId } : {}),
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
      setSelectedPlugins([]);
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
    <ControlButton
      className="os-account"
      aria-label={signedIn ? '个人中心' : '登录 KeeCo'}
      onClick={() =>
        signedIn ? navigate(applicationCatalog.profile.href) : requestLogin('manual')
      }
    >
      {signedIn ? user?.name?.slice(0, 2) || '我' : '登录'}
    </ControlButton>
  );
  const desktopActions = (
    <div className="os-topbar-actions">
      <ControlButton
        ref={searchButton}
        aria-label="搜索工作空间"
        aria-expanded={searchOpen}
        onClick={() => {
          setSearchOpen(true);
        }}
      >
        <Search size={19} />
      </ControlButton>
      <Link to="/notifications" aria-label="通知中心">
        <Bell size={19} />
      </Link>
      <Link to="/settings?section=appearance" aria-label="系统设置">
        <Settings2 size={19} />
      </Link>
      <ControlButton
        aria-label={applicationCatalog.applications.name}
        title={applicationCatalog.applications.name}
        onClick={() => navigate('/applications')}
      >
        <SharedApplicationGlyph icon={applicationCatalog.applications.icon} size={19} />
      </ControlButton>
      {account}
    </div>
  );
  const dockActions = (
    <div className="os-topbar-actions">
      <ControlButton
        ref={searchButton}
        aria-label="搜索工作空间"
        aria-expanded={searchOpen}
        onClick={() => {
          setSearchOpen(true);
        }}
      >
        <ApplicationIcon index={6} icon={Search} tone="slate" />
        <span>搜索</span>
      </ControlButton>
      <Link to="/notifications" aria-label="通知中心">
        <ApplicationIcon index={6} icon={Bell} tone="slate" />
        <span>{applicationCatalog.notifications.name}</span>
      </Link>
    </div>
  );
  const dockAccount = (
    <ControlButton
      aria-label={signedIn ? '个人中心' : '登录 KeeCo'}
      onClick={() =>
        signedIn ? navigate(applicationCatalog.profile.href) : requestLogin('manual')
      }
    >
      <SharedApplicationGlyph icon={applicationCatalog.profile.icon} size={24} />
      <span>{signedIn ? applicationCatalog.profile.name : '未登录'}</span>
    </ControlButton>
  );

  const sessionComposeHeading = (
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
  );

  const sessionComposeCard = (
    <section className="os-card os-session-compose" aria-label="向 KeeCo 发消息">
      {!unified && !mobile && sessionComposeHeading}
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
        inputAriaLabel={unified ? '首页消息输入' : '桌面消息输入'}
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
        modelsError={
          signedIn && models.error
            ? '模型列表加载失败，请重试。'
            : modelId === 'auto'
              ? defaultModel.errorMessage
              : undefined
        }
        onModelsReload={() => {
          if (signedIn) {
            void models.refetch();
            void defaultModel.refetch();
          } else requestLogin('manual');
        }}
        modelId={signedIn ? modelId : 'auto'}
        defaultModelLabel={defaultModel.label}
        defaultModelId={defaultModel.data?.effectiveModelId ?? undefined}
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
          {
            id: 'knowledge',
            label: '知识库',
            description: '指定知识来源，未选择时由 AI 按需检索',
            icon: BookOpen,
            onSelect: () => (signedIn ? setKnowledgeOpen(true) : requestLogin('manual'))
          }
        ]}

        pluginControl={sessionPlugins.control}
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
      {!unified && signedIn ? (
        <Link className="personal-companion-invite" to="/session/heart-to-heart">
          <span className="personal-companion-invite-icon">
            <Heart size={21} aria-hidden />
          </span>
          <span className="personal-companion-invite-copy">
            <strong>交心</strong>
            <small>说说近况，聊聊你的习惯和偏好</small>
          </span>
          <ChevronRight className="personal-companion-invite-arrow" size={17} aria-hidden />
        </Link>
      ) : null}
      {!unified && (
        <SessionRecommendations
          onSelect={preparePrompt}
          disabled={!signedIn}
          identityKey={user?.id}
        />
      )}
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

  if (unified)
    return (
      <>
        <HomeOverview
          sessions={recentSessions}
          signedIn={signedIn}
          loading={signedIn && recent.isLoading}
          error={Boolean(recent.error)}
          onRetry={() => void recent.refetch()}
          identity={`${user?.accountId ?? user?.id ?? 'guest'}:${user?.tenantId ?? ''}`}
          composer={sessionComposeCard}
          draft={prompt}
          attachmentNames={files.map(({ file }) => file.name)}
          onStartIdea={() => {
            setPrompt((current) => (current.trim() ? current : '我有一个想法，想和你一起理一理：'));
            composer.current?.focus();
          }}
          onChooseFiles={() => homeFileInput.current?.click()}
        />
        <input
          ref={homeFileInput}
          type="file"
          multiple
          hidden
          aria-label="首页选择资料"
          onChange={(event) => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (!selected.length) return;
            setFiles((current) => [
              ...current,
              ...selected.map((file) => ({ id: nextComposerKey('file'), file }))
            ]);
            composer.current?.focus();
          }}
        />
        {searchPanel}
      </>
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
              <SystemOverview
                signedIn={signedIn}
                identity={{ tenantId: user?.tenantId, userId: user?.id }}
              />
              <ClockWidget now={now} />
            </div>
          </div>
        )}
        {dockHost ? createPortal(dockActions, dockHost) : (mobile || !docked) && desktopActions}
        {dockAccountHost && createPortal(dockAccount, dockAccountHost)}
      </header>
      <div className="os-desktop-content">
        {mobile && sessionComposeHeading}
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
        {signedIn && centered && (recentSessions.length > 0 || recent.error) && (
          <section className="os-recent-sessions" aria-label="最近会话">
            <h2>最近会话</h2>
            {recent.error && (
              <p className="os-recent-sessions-error" role="status">
                暂时无法加载最近会话
                <ControlButton htmlType="button" onClick={() => void recent.refetch()}>
                  重试
                </ControlButton>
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
        <div ref={composerDock} className="os-desktop-compose-dock" hidden={composerHidden}>
          {sessionComposeCard}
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
