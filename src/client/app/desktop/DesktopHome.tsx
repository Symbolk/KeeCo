import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useTranslation } from 'react-i18next';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { WhiteboardDialog, useWhiteboardCommands } from '@keeco/plugins/builtin/whiteboard/client';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { useQuery } from '@tanstack/react-query';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Bell, ChevronRight, Heart, MessageSquare, PanelLeft, Plus, Search, Settings2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { applicationCatalog } from '../../shared/applications/catalog';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { ApplicationGlyph as SharedApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { OfficePreviewProvider } from '../../shared/agent/OfficePreview';
import SessionComposerAdapter, {
  type SessionComposerSurface
} from '../session/SessionComposerAdapter';
import { useSessionView } from '../session/useSessionView';
import { useSharedSessionLayout } from '../session/SessionLayout';
import { loadSessionDraftAgent, saveSessionDraftAgent } from '../session/sessionDraft';
import type { AgentInputComposerAgent } from '@keeco/components/advanced';
import { listSessions } from '../session/sessionApi';
import { ApplicationIcon } from '../workspace/applications';
import { SystemOverview } from './SystemOverview';
import { WorkspaceSearch } from './WorkspaceSearch';
import { SessionRecommendations } from '../session/SessionRecommendations';
import { HomeOverview } from './HomeOverview';
import './DesktopHome.css';
import './HomeOverview.css';
import '../session/session.css';
import '../session/projects.css';
import '../session/personalCompanion.css';

const apps = (
  ['files', 'knowledge', 'memory', 'highlights', 'agents', 'automation', 'market'] as const
).map((id) => ({
  ...applicationCatalog[id],
  short: applicationCatalog[id].name,
  to: applicationCatalog[id].href
}));

function ClockWidget({ now }: { now: Date }) {
  useInterfaceLanguage();
  return (
    <section className="os-card os-clock" aria-label={interfaceCopy('日期与时间')}>
      <div>
        <span>
          {now.toLocaleDateString(interfaceLocale(), {
            month: 'long',
            day: 'numeric',
            weekday: 'short'
          })}
        </span>
        <time dateTime={now.toISOString()}>
          {now.toLocaleTimeString(interfaceLocale(), {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
          })}
        </time>
        <small>{interfaceCopy('保持好奇，奔赴更大的世界')}</small>
      </div>
    </section>
  );
}

interface DesktopHomeProps {
  unified?: boolean;
  background?: boolean;
  docked?: boolean;
  composerHidden?: boolean;
  minimizedApplicationIds?: string[];
  windowCards?: ReactNode;
}

export default function DesktopHome(props: DesktopHomeProps) {
  useInterfaceLanguage();
  useTranslation();
  const { user } = useAuth();
  return (
    <OfficePreviewProvider key={user?.accountId ?? user?.id ?? 'guest'}>
      <HomeSession {...props} />
    </OfficePreviewProvider>
  );
}

function HomeSession(props: DesktopHomeProps) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const session = useSessionView(null);
  const navigate = useNavigate();
  const [drawingError, setDrawingError] = useState('');
  const [drawing, setDrawing] = useState<{ id: string; title: string }>();
  const [drawingPrefill, setDrawingPrefill] = useState<{
    text: string;
    files?: File[];
    key: string;
  }>();
  const drawingSequence = useRef(0);
  const whiteboard = useWhiteboardCommands({
    enabled: Boolean(user),
    scope: (user?.accountId ?? user?.id ?? 'guest') + ':new',
    onOpen: (board) => {
      setDrawingError('');
      setDrawing(board);
    },
    onError: setDrawingError
  });
  const [generation, setGeneration] = useState(0);
  const [agent, setAgent] = useState<AgentInputComposerAgent | undefined>(() =>
    loadSessionDraftAgent(user?.id, 'new')
  );
  return (
    <>
      <SessionComposerAdapter
        key={generation}
        scope="new"
        workspaceCommands={whiteboard.commands}
        prefill={drawingPrefill}
        attachedTop={drawingError ? <p role="alert">{drawingError}</p> : undefined}
        session={session}
        agentId={agent?.id}
        agentName={agent?.name}
        onAgentChange={(next) => {
          setAgent(next);
          saveSessionDraftAgent(user?.id, 'new', next);
        }}
        projectContext={{
          projectId: null,
          onChange: (id) => {
            if (id) navigate('/session?project=' + encodeURIComponent(id));
          },
          onRestore: () => {
            setDrawingPrefill(undefined);
            setGeneration((current) => current + 1);
          }
        }}
        renderSurface={(surface) => (
          <DesktopHomeShell
            {...props}
            surface={surface}
            nativeAgentName={agent?.id.startsWith('external:') ? agent.name : undefined}
          />
        )}
      />
      {drawing && (
        <WhiteboardDialog
          boardId={drawing.id}
          onClose={() => setDrawing(undefined)}
          onAsk={(text, files) =>
            setDrawingPrefill({ text, files, key: `whiteboard-use-${++drawingSequence.current}` })
          }
        />
      )}
    </>
  );
}

function DesktopHomeShell({
  unified = false,
  background = false,
  docked = false,
  composerHidden = false,
  minimizedApplicationIds = [],
  windowCards,
  surface,
  nativeAgentName
}: DesktopHomeProps & { surface: SessionComposerSurface; nativeAgentName?: string }) {
  useInterfaceLanguage();
  const mobile = useCompactViewport();
  const sessionLayout = useSharedSessionLayout();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const signedIn = status === 'authenticated';
  const navigate = useNavigate();
  const location = useLocation();
  const [now, setNow] = useState(() => new Date());
  const { value: prompt, preparePrompt, addFiles } = surface;
  const [searchOpen, setSearchOpen] = useState(false);
  const [dockHost, setDockHost] = useState<HTMLElement | null>(null);
  const [dockAccountHost, setDockAccountHost] = useState<HTMLElement | null>(null);
  const [dockOverlayHost, setDockOverlayHost] = useState<HTMLElement | null>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const homeFileInput = useRef<HTMLInputElement>(null);
  const composerDock = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  const freshLocation = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!unified || !location.state?.newConversation || freshLocation.current === location.key)
      return;
    if (surfaceRef.current.startFresh()) freshLocation.current = location.key;
  }, [unified, location.key, location.state, surface.ready]);
  const centered = !background && minimizedApplicationIds.length === 0;
  const recent = useQuery({
    queryKey: ['sessions', user?.tenantId, user?.id, 'desktop-recent'],
    queryFn: () => listSessions({ limit: unified ? 12 : 5 }),
    enabled: signedIn && centered && !unified,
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

  const account = (
    <ControlButton
      className="os-account"
      aria-label={signedIn ? interfaceCopy('个人中心') : interfaceCopy('登录 KeeCo')}
      onClick={() =>
        signedIn ? navigate(applicationCatalog.profile.href) : requestLogin('manual')
      }
    >
      {signedIn ? user?.name?.slice(0, 2) || interfaceCopy('我') : interfaceCopy('登录')}
    </ControlButton>
  );
  const desktopActions = (
    <div className="os-topbar-actions">
      <ControlButton
        ref={searchButton}
        data-control="workspace-search"
        aria-label={interfaceCopy('搜索工作空间')}
        aria-expanded={searchOpen}
        onClick={() => {
          setSearchOpen(true);
        }}
      >
        <Search size={19} />
      </ControlButton>
      <Link to="/notifications" data-control="notifications" aria-label={interfaceCopy('通知中心')}>
        <Bell size={19} />
      </Link>
      <Link to="/settings?section=general" aria-label={interfaceCopy('系统设置')}>
        <Settings2 size={19} />
      </Link>
      {account}
    </div>
  );
  const dockActions = (
    <div className="os-topbar-actions">
      <ControlButton
        ref={searchButton}
        data-control="workspace-search"
        aria-label={interfaceCopy('搜索工作空间')}
        aria-expanded={searchOpen}
        onClick={() => {
          setSearchOpen(true);
        }}
      >
        <ApplicationIcon index={6} icon={Search} tone="slate" />
        <span>{interfaceCopy('搜索')}</span>
      </ControlButton>
      <Link to="/notifications" data-control="notifications" aria-label={interfaceCopy('通知中心')}>
        <ApplicationIcon index={6} icon={Bell} tone="slate" />
        <span>{applicationCatalog.notifications.name}</span>
      </Link>
    </div>
  );
  const dockAccount = (
    <ControlButton
      aria-label={signedIn ? interfaceCopy('个人中心') : interfaceCopy('登录 KeeCo')}
      onClick={() =>
        signedIn ? navigate(applicationCatalog.profile.href) : requestLogin('manual')
      }
    >
      <SharedApplicationGlyph icon={applicationCatalog.profile.icon} size={24} />
      <span>{signedIn ? applicationCatalog.profile.name : interfaceCopy('未登录')}</span>
    </ControlButton>
  );

  const sessionComposeHeading = (
    <header className="os-session-compose-heading">
      <ApplicationIcon index={7} className="os-orb" />
      <div>
        <h1>
          {mobile ? (
            interfaceCopy('今天，想做点什么？')
          ) : (
            <>
              {interfaceCopy('和 KeeCo 一起，')}
              <br />
              {interfaceCopy('让想法变成成果')}
              <span className="os-caret"> |</span>
            </>
          )}
        </h1>
      </div>
    </header>
  );

  const sessionComposeCard = (
    <section className="os-card os-session-compose" aria-label={interfaceCopy('向 KeeCo 发消息')}>
      {!unified && !mobile && sessionComposeHeading}
      {surface.composer}
      {!unified && signedIn ? (
        <Link className="personal-companion-invite" to="/session/heart-to-heart">
          <span className="personal-companion-invite-icon">
            <Heart size={21} aria-hidden />
          </span>
          <span className="personal-companion-invite-copy">
            <strong>{interfaceCopy('交心')}</strong>
            <small>{interfaceCopy('说说近况，聊聊你的习惯和偏好')}</small>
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
    />
  );

  // Compact phone header for the unified home: navigation, search and a fresh
  // conversation reach the SAME handlers as the desktop shell (history drawer
  // through the shared session layout, this panel's search dialog, the
  // newConversation location chain that guards through surface.startFresh).
  const homeMobileHeader = mobile && unified && (
    <header className="home-mobile-header">
      {sessionLayout && (
        <button
          type="button"
          className="home-mobile-header-button"
          aria-label={sessionLayout.historyOpen ? '收起项目与会话' : '打开项目与会话'}
          aria-expanded={sessionLayout.historyOpen}
          onClick={() => sessionLayout.toggleHistory()}
        >
          <PanelLeft size={19} aria-hidden />
        </button>
      )}
      <h2 className="home-mobile-header-title">会话</h2>
      <div className="home-mobile-header-actions">
        <button
          ref={searchButton}
          type="button"
          className="home-mobile-header-button"
          aria-label="搜索工作空间"
          aria-haspopup="dialog"
          aria-expanded={searchOpen}
          onClick={() => setSearchOpen(true)}
        >
          <Search size={19} aria-hidden />
        </button>
        <Link
          to="/"
          state={{ newConversation: true }}
          className="home-mobile-header-button"
          aria-label="新会话"
        >
          <Plus size={19} aria-hidden />
        </Link>
      </div>
    </header>
  );

  if (unified)
    return (
      <>
        {homeMobileHeader}
        <HomeOverview
          nativeAgentName={nativeAgentName}
          composer={sessionComposeCard}
          draft={prompt}
          attachmentNames={surface.attachmentNames}
          onStartIdea={() => {
            preparePrompt(interfaceCopy('我有一个想法，想和你一起理一理：'), true);
          }}
          onChooseFiles={() => homeFileInput.current?.click()}
        />
        <input
          ref={homeFileInput}
          type="file"
          multiple
          hidden
          aria-label={interfaceCopy('首页选择资料')}
          onChange={(event) => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (!selected.length) return;
            addFiles(selected);
          }}
        />
        {searchPanel}
      </>
    );

  return (
    <main
      className={`os-desktop${mobile ? ' os-mobile' : ''}${signedIn ? '' : ' os-desktop-guest'}${centered ? ' os-desktop-centered' : ''}`}
      aria-label={interfaceCopy('桌面')}
    >
      <header className="os-topbar" inert={background && mobile}>
        <Link to="/" className="os-brand" aria-label={interfaceCopy('KeeCo 首页')}>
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
              <p>{interfaceCopy('一起，共赴山海')}</p>
              <span>
                A More Open World
                <br />
                With AI.
              </span>
            </div>
          </div>
        )}
        {signedIn && (
          <div className="os-desktop-grid" inert={background} aria-hidden={background}>
            {!mobile && windowCards}
          </div>
        )}
        {signedIn && centered && (recentSessions.length > 0 || recent.error) && (
          <section className="os-recent-sessions" aria-label={interfaceCopy('最近会话')}>
            <h2>{interfaceCopy('最近会话')}</h2>
            {recent.error && (
              <p className="os-recent-sessions-error" role="status">
                {interfaceCopy('暂时无法加载最近会话')}
                <ControlButton htmlType="button" onClick={() => void recent.refetch()}>
                  {interfaceCopy('重试')}
                </ControlButton>
              </p>
            )}
            <ul>
              {recentSessions.map((session) => (
                <li key={session.id}>
                  <Link to={`/session/${encodeURIComponent(session.id)}`}>
                    <MessageSquare size={16} aria-hidden="true" />
                    <span className="os-recent-session-title">
                      {session.title.trim() || interfaceCopy('未命名会话')}
                    </span>
                    {session.updatedAt && (
                      <time dateTime={session.updatedAt}>
                        {new Date(session.updatedAt).toLocaleDateString(interfaceLocale(), {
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
      {mobile && <MobileNavigation />}
    </main>
  );
}

function MobileNavigation() {
  useInterfaceLanguage();
  return (
    <nav aria-label={interfaceCopy('应用底部导航')} className="os-mobile-navigation">
      <Link to="/" aria-current="page">
        <SharedApplicationGlyph icon={applicationCatalog.desktop.icon} size={22} />
        <span>{applicationCatalog.desktop.name}</span>
      </Link>
      {apps
        .filter((_, i) => [0, 1, 4, 5].includes(i))
        .map((app) => (
          <Link key={app.name} to={app.to}>
            <SharedApplicationGlyph icon={app.icon} size={22} />
            <span>{app.short}</span>
          </Link>
        ))}
    </nav>
  );
}
