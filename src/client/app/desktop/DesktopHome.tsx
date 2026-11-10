import { TodoHomeSection } from '../todos/TodoHomeSection';
import { Button } from '@keeco/components/basic';
import { sessionTitle } from '../session/sessionTitle';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { resolveBrandingAsset, useBranding } from '@keeco/shared/branding';
import { useTranslation } from 'react-i18next';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { WhiteboardDialog, useWhiteboardCommands } from '@keeco/plugins/builtin/whiteboard/client';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { useHostFeature } from '@keeco/shared/host/useHostFeature';
import { useQuery } from '@tanstack/react-query';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Bell, ChevronRight, MessageSquare, Search, Settings2 } from 'lucide-react';
import { NavigationMenuIcon } from '@keeco/components/basic/NavigationMenuIcon';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { applicationCatalog } from '../../shared/applications/catalog';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { ApplicationGlyph as SharedApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { OfficePreviewProvider, useOfficePreview } from '../../shared/agent/OfficePreview';
import { readOpenOfficeDocument } from '../../shared/agent/openOfficeDocument';
import { useMeetingComposerContribution } from '@keeco/plugins/builtin/meeting/client';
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
import { MobileHomeDevices } from './MobileHomeDevices';
import { MobileDeviceSessions } from './MobileDeviceSessions';
import { MobileHomeActions } from './MobileHomeActions';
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
    <OfficePreviewProvider key={authSubjectId(user) ?? user?.id ?? 'guest'}>
      <HomeSession {...props} />
    </OfficePreviewProvider>
  );
}

function HomeSession(props: DesktopHomeProps) {
  const meetingContribution = useMeetingComposerContribution();
  useInterfaceLanguage();
  const { user } = useAuth();
  const location = useLocation();
  const session = useSessionView(null);
  const navigate = useNavigate();
  const [drawingError, setDrawingError] = useState('');
  const [drawing, setDrawing] = useState<{ id: string; title: string }>();
  const [drawingPrefill, setDrawingPrefill] = useState<{
    text: string;
    files?: File[];
    attachmentIds?: string[];
    key: string;
  }>();
  const drawingSequence = useRef(0);
  useEffect(() => {
    const request = location.state?.whiteboardPrefill;
    if (!request || typeof request.text !== 'string') return;
    setDrawingPrefill({ ...request, key: `whiteboard-route-${++drawingSequence.current}` });
    const state = { ...location.state };
    delete state.whiteboardPrefill;
    void navigate(location.pathname + location.search, { replace: true, state });
  }, [location.pathname, location.search, location.state, navigate]);
  const whiteboard = useWhiteboardCommands({
    enabled: Boolean(user),
    scope: (authSubjectId(user) ?? user?.id ?? 'guest') + ':new',
    onOpen: (board) => {
      setDrawingError('');
      setDrawing(board);
    },
    onError: setDrawingError
  });
  const office = useOfficePreview();
  const openedDocument = useRef<string | null>(null);
  useEffect(() => {
    const file = readOpenOfficeDocument(location.state);
    if (!file || openedDocument.current === file.documentId) return;
    openedDocument.current = file.documentId;
    const rest = { ...(location.state as Record<string, unknown>) };
    delete rest.openOfficeDocument;
    navigate(
      { pathname: location.pathname, search: location.search },
      { replace: true, state: rest }
    );
    void office.openOfficePreview(file);
  }, [location.pathname, location.search, location.state, navigate, office.openOfficePreview]);
  const [generation, setGeneration] = useState(0);
  const [agent, setAgent] = useState<AgentInputComposerAgent | undefined>(() =>
    loadSessionDraftAgent(user?.id, 'new')
  );
  return (
    <>
      <SessionComposerAdapter
        promptForModelSetup={
          !props.background &&
          !props.composerHidden &&
          !new URLSearchParams(location.search).has('homeDevice')
        }
        contributions={[meetingContribution]}
        key={generation}
        scope="new"
        freshStartKey={props.unified && location.state?.newConversation ? location.key : undefined}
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
        renderSurface={(surface) => <DesktopHomeShell {...props} surface={surface} />}
      />
      {drawing && (
        <WhiteboardDialog
          boardId={drawing.id}
          onClose={() => setDrawing(undefined)}
          onAsk={(text, files, attachmentIds) =>
            setDrawingPrefill({
              text,
              files,
              attachmentIds,
              key: `whiteboard-use-${++drawingSequence.current}`
            })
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
  surface
}: DesktopHomeProps & { surface: SessionComposerSurface }) {
  useInterfaceLanguage();
  const { profile: branding } = useBranding();
  const mobile = useCompactViewport();
  const overviewAvailable = useHostFeature('homeOverview');
  const sessionLayout = useSharedSessionLayout();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const signedIn = status === 'authenticated';
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const { preparePrompt } = surface;
  const [searchOpen, setSearchOpen] = useState(false);
  const [homeParams, setHomeParams] = useSearchParams();
  const selectedDevice = homeParams.get('homeDevice') ?? '';
  const todoPage = homeParams.get('homeView') === 'todos';
  const selectDevice = (id: string) => {
    setHomeParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (id) next.set('homeDevice', id);
        else next.delete('homeDevice');
        return next;
      },
      { replace: true }
    );
  };
  const [dockHost, setDockHost] = useState<HTMLElement | null>(null);
  const [dockAccountHost, setDockAccountHost] = useState<HTMLElement | null>(null);
  const [dockOverlayHost, setDockOverlayHost] = useState<HTMLElement | null>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const recentMoreButton = useRef<HTMLButtonElement>(null);
  const returnToRecent = useRef(false);
  const composerDock = useRef<HTMLDivElement>(null);
  const centered = !background && minimizedApplicationIds.length === 0;
  const sharedRecent = mobile && unified ? sessionLayout?.recentHistory : undefined;
  const recent = useQuery({
    queryKey: ['sessions', user?.tenantId, user?.id, 'desktop-recent'],
    queryFn: () => listSessions({ limit: unified ? 12 : 5 }),
    enabled:
      signedIn &&
      centered &&
      !sharedRecent &&
      (!unified || !overviewAvailable || mobile) &&
      !selectedDevice &&
      !searchOpen,
    retry: false
  });
  const recentSessions =
    (sharedRecent?.sessions ?? recent.data?.sessions)?.slice(
      0,
      mobile && unified ? 3 : unified ? 12 : 4
    ) ?? [];
  const recentError = sharedRecent?.error ?? (!sharedRecent ? recent.error : undefined);
  const recentLoading = sharedRecent ? sharedRecent.loading : recent.isPending;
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
    const focusRecent = returnToRecent.current;
    returnToRecent.current = false;
    requestAnimationFrame(() =>
      (focusRecent ? recentMoreButton.current : searchButton.current)?.focus()
    );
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

  const recentContent =
    signedIn &&
    centered &&
    (recentSessions.length > 0 || recentError || !overviewAvailable || (mobile && unified)) ? (
      <section className="os-recent-sessions" aria-label={interfaceCopy('最近会话')}>
        <h2>{interfaceCopy('最近会话')}</h2>
        {recentError && (
          <p className="os-recent-sessions-error" role="status">
            {interfaceCopy('暂时无法加载最近会话')}
            <ControlButton
              htmlType="button"
              onClick={() =>
                sharedRecent ? sessionLayout?.refreshHistory() : void recent.refetch()
              }
            >
              {interfaceCopy('重试')}
            </ControlButton>
          </p>
        )}
        {recentLoading && !recentError && !recentSessions.length && (
          <p role="status">{interfaceCopy('正在读取会话…')}</p>
        )}
        {!recentLoading && !recentError && !recentSessions.length && (
          <p>{interfaceCopy('暂无会话')}</p>
        )}
        <ul>
          {recentSessions.map((session) => (
            <li key={session.id}>
              <Link to={`/session/${encodeURIComponent(session.id)}`}>
                <MessageSquare size={16} aria-hidden="true" />
                <span className="os-recent-session-title">{sessionTitle(session)}</span>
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
        {mobile && unified && !recentLoading && !recentError && recentSessions.length > 0 && (
          <ControlButton
            ref={recentMoreButton}
            htmlType="button"
            onClick={() => {
              returnToRecent.current = true;
              setSearchOpen(true);
            }}
          >
            {interfaceCopy('查看全部会话')}
          </ControlButton>
        )}
      </section>
    ) : null;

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
      inline={mobile && unified}
      initialCategory={mobile && unified ? 'sessions' : undefined}
      emptyContent={mobile && unified ? sessionLayout?.mobileHistory : undefined}
      beforeNavigate={sessionLayout?.beforeNavigate}
      onLogin={() => {
        closeSearch();
        requestLogin('manual');
      }}
    />
  );

  // The phone header retains the shared navigation and connection flows.
  const homeMobileHeader = mobile && unified && (
    <header className="home-mobile-header">
      {sessionLayout && (
        <Button
          htmlType="button"
          className="home-mobile-header-button mobile-navigation-trigger"
          aria-label={interfaceCopy('展开导航')}
          aria-expanded={sessionLayout.historyOpen}
          onClick={() => sessionLayout.toggleHistory()}
        >
          <NavigationMenuIcon />
        </Button>
      )}
      <h1 className="home-mobile-header-title">KeeCo</h1>
      <div className="home-mobile-header-actions">
        <MobileHomeActions />
      </div>
    </header>
  );

  if (unified && mobile)
    return (
      <div className="mobile-session-home">
        {!searchOpen && !todoPage && homeMobileHeader}
        {!searchOpen && !todoPage && (
          <div className="mobile-home-search">
            <Button
              ref={searchButton}
              htmlType="button"
              aria-label={interfaceCopy('搜索会话')}
              aria-expanded={searchOpen}
              onClick={() => {
                returnToRecent.current = false;
                setSearchOpen(true);
              }}
            >
              <Search size={19} aria-hidden />
              <span>{interfaceCopy('搜索')}</span>
            </Button>
          </div>
        )}
        {!todoPage && <MobileHomeDevices selected={selectedDevice} onSelect={selectDevice} />}
        <div className="mobile-home-list">
          {searchOpen && !selectedDevice && searchPanel}
          {selectedDevice && (
            <MobileDeviceSessions
              key={selectedDevice}
              deviceId={selectedDevice}
              searchOpen={searchOpen}
              onCloseSearch={closeSearch}
            />
          )}
          <div className="mobile-home-overview" hidden={searchOpen || Boolean(selectedDevice)}>
            {!todoPage && recentContent}
            {overviewAvailable ? (
              <HomeOverview compact active={!searchOpen && !selectedDevice} />
            ) : (
              <TodoHomeSection active={!searchOpen && !selectedDevice} />
            )}
          </div>
        </div>
        <div
          className="mobile-home-composer"
          hidden={searchOpen || Boolean(selectedDevice) || todoPage}
        >
          {sessionComposeCard}
        </div>
      </div>
    );

  if (unified)
    return (
      <>
        {homeMobileHeader}
        {overviewAvailable ? (
          <HomeOverview composer={sessionComposeCard} />
        ) : (
          <section className="workspace-home" aria-label={interfaceCopy('首页')}>
            <div className="workspace-home-content">
              <div className="workspace-home-history">
                {recentContent}
                <TodoHomeSection active={!background} />
              </div>
              <div className="workspace-home-composer">{sessionComposeCard}</div>
            </div>
          </section>
        )}
        {searchPanel}
      </>
    );

  return (
    <main
      className={`os-desktop${mobile ? ' os-mobile' : ''}${signedIn ? '' : ' os-desktop-guest'}${centered ? ' os-desktop-centered' : ''}`}
      aria-label={interfaceCopy('桌面')}
    >
      <header className="os-topbar" inert={background && mobile}>
        <Link to="/" className="os-brand" aria-label={branding.productName}>
          <img
            className="os-brand-logo-light"
            src={resolveBrandingAsset(branding, 'logo', '/logo.svg')}
            alt=""
            data-brand-asset={branding.assets.logo ? 'custom' : undefined}
          />
          <img
            className="os-brand-logo-dark"
            src={resolveBrandingAsset(branding, 'logo_dark', '/logo-dark.svg')}
            alt=""
            data-brand-asset={branding.assets.logo_dark ? 'custom' : undefined}
          />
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
        {signedIn && (
          <div className="os-desktop-grid" inert={background} aria-hidden={background}>
            {!mobile && windowCards}
          </div>
        )}
        {recentContent}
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
