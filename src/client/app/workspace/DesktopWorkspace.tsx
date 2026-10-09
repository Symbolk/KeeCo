import {
  Activity,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { App, Button, Modal } from 'antd';
import { ArrowLeft, ChevronLeft, ChevronRight, LayoutGrid, X } from 'lucide-react';
import {
  matchRoutes,
  useLocation,
  useNavigate,
  useRoutes,
  type Location,
  type RouteObject
} from 'react-router-dom';
import { useAuth } from '@tlaic/shared/auth';
import { PageErrorBoundary } from '@tlaic/shared/ui';
import { isDesktopHome, useDesktopStyle } from '../../shared/systemAppearance/preferences';
import { menuAccountKey, rememberLastPage } from '../../shared/menu/preferences';
import { resolveManagementRoute } from '../../shared/menu/resolve';
import DesktopHome from '../desktop/DesktopHome';
import {
  ApplicationGlyph,
  applicationForLocation,
  desktopApplications,
  type DesktopApplication
} from './applications';
import { DesktopWindowProvider } from '../../shared/workspace/DesktopWindowContext';
import { ApplicationTitlebar } from '../../shared/ui/ApplicationTitlebar';
import { WindowControls } from '../../shared/ui/WindowControls';
import { WindowResize } from './WindowResize';
import { fitWindow } from './windowGeometry';
import { MinimizedApplicationCard } from './MinimizedApplicationCard';
import './DesktopWorkspace.css';
import './MobileWorkspace.css';

interface ApplicationWindow {
  id: string;
  application: DesktopApplication;
  location: Location;
  history: Location[];
  forwardHistory: Location[];
  contentKey: string;
  maximized: boolean;
  minimized: boolean;
  x: number;
  y: number;
  width?: number;
  height?: number;
}
function WindowContent({ routes, location }: { routes: RouteObject[]; location: Location }) {
  return useRoutes(routes, location);
}
function routeKey(location: Location) {
  return location.pathname + location.search + location.hash;
}
function synchronize(windows: ApplicationWindow[], location: Location): ApplicationWindow[] {
  if (isDesktopHome(location)) return windows.map((item) => ({ ...item, minimized: true }));
  const application = applicationForLocation(location);
  const previous = windows.find((item) => item.id === application.id);
  if (previous?.location.key === location.key) return windows;
  const maximizeRequested = location.state?.desktopWindowMaximized === true;
  // Keep the launched instance alive when submission replaces transient route state.
  const launchKey = location.state?.composerLaunchId;
  const startsNewCollaboration =
    application.id === 'session' &&
    location.pathname === '/agent' &&
    !new URLSearchParams(location.search).has('cid') &&
    Boolean(previous && new URLSearchParams(previous.location.search).has('cid'));
  const contentKey =
    typeof launchKey === 'string'
      ? launchKey
      : startsNewCollaboration
        ? location.key
        : (previous?.contentKey ?? application.id);
  // Consume the opening request so restoring/reactivating this window keeps its size.
  const storedLocation = maximizeRequested
    ? { ...location, state: { ...location.state, desktopWindowMaximized: undefined } }
    : location;
  const next: ApplicationWindow = previous
    ? {
        ...previous,
        location: storedLocation,
        contentKey,
        maximized: maximizeRequested || previous.maximized,
        minimized: false,
        forwardHistory:
          routeKey(previous.location) === routeKey(location) ? previous.forwardHistory : [],
        history:
          routeKey(previous.location) === routeKey(location)
            ? previous.history
            : [...previous.history.slice(-19), previous.location]
      }
    : {
        id: application.id,
        application,
        location: storedLocation,
        contentKey,
        history: [],
        forwardHistory: [],
        maximized: true,
        minimized: false,
        x: Math.min(windows.length, 4) * 18,
        y: Math.min(windows.length, 4) * 18
      };
  return [...windows.filter((item) => item.id !== next.id), next];
}

export default function DesktopWorkspace({
  routes,
  uxReview = false
}: {
  routes: RouteObject[];
  uxReview?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, status } = useAuth();
  const { modal } = App.useApp();
  const { style, compact } = useDesktopStyle();
  const [windows, setWindows] = useState<ApplicationWindow[]>(() => synchronize([], location));
  const [lastLocation, setLastLocation] = useState(location);
  const [titlebarElements, setTitlebarElements] = useState<Record<string, HTMLElement | null>>({});
  const titlebarRefs = useRef(new Map<string, (element: HTMLDivElement | null) => void>());
  function titlebarRef(id: string) {
    if (!titlebarRefs.current.has(id)) {
      titlebarRefs.current.set(id, (element) => {
        setTitlebarElements((current) => {
          if (current[id] === element) return current;
          const next = { ...current };
          if (element) next[id] = element;
          else delete next[id];
          return next;
        });
      });
    }
    return titlebarRefs.current.get(id)!;
  }
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [closing, setClosing] = useState<string>();
  const warnings = useRef(new Map<string, string>());
  const identity = user ? `${user.tenantId}:${user.id}` : null;
  const previousIdentity = useRef<string | null | undefined>(
    status === 'loading' ? undefined : identity
  );
  const desktop = isDesktopHome(location);
  const activeId = desktop ? undefined : applicationForLocation(location).id;
  const active = windows.find((item) => item.id === activeId);
  const fullscreen = active?.maximized === true;
  const mobile = compact || style === 'ios' || style === 'android';
  const workspace = useRef<HTMLDivElement>(null);
  const drag = useRef<
    | {
        id: string;
        pointerId: number;
        startX: number;
        startY: number;
        x: number;
        y: number;
        left: number;
        top: number;
        width: number;
      }
    | undefined
  >(undefined);

  if (lastLocation !== location) {
    setLastLocation(location);
    setWindows((current) =>
      synchronize(closing ? current.filter((item) => item.id !== closing) : current, location)
    );
    if (closing) setClosing(undefined);
  }
  useLayoutEffect(() => {
    if (status === 'loading') return;
    if (previousIdentity.current !== undefined && previousIdentity.current !== identity) {
      setWindows([]);
      warnings.current.clear();
      navigate('/', { replace: true });
    }
    previousIdentity.current = identity;
  }, [identity, status, navigate]);
  useEffect(() => {
    if (activeId)
      workspace.current
        ?.querySelector<HTMLElement>(`[data-window-id="${activeId}"]`)
        ?.focus({ preventScroll: true });
  }, [activeId]);
  useLayoutEffect(() => {
    if (mobile) return;
    const fit = () => {
      const root = workspace.current;
      if (!root) return;
      const viewport = root.getBoundingClientRect();
      if (!viewport.width || !viewport.height) return;
      const offsets = new Map<string, { dx: number; dy: number; width: number; height: number }>();
      root
        .querySelectorAll<HTMLElement>(
          '.desktop-application-window:not([hidden]):not(.is-maximized)'
        )
        .forEach((panel) => {
          const bounds = panel.getBoundingClientRect();
          const rect = {
            left: bounds.left - viewport.left,
            top: bounds.top - viewport.top,
            width: bounds.width,
            height: bounds.height
          };
          const next = fitWindow(rect, viewport);
          if (
            next.left !== rect.left ||
            next.top !== rect.top ||
            next.width !== rect.width ||
            next.height !== rect.height
          )
            offsets.set(panel.dataset.windowId!, {
              dx: next.left - rect.left,
              dy: next.top - rect.top,
              width: next.width,
              height: next.height
            });
        });
      if (offsets.size)
        setWindows((current) =>
          current.map((item) => {
            const offset = offsets.get(item.id);
            return offset
              ? {
                  ...item,
                  x: item.x + offset.dx,
                  y: item.y + offset.dy,
                  width: offset.width,
                  height: offset.height
                }
              : item;
          })
        );
    };
    let frame: number;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    fit();
    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }, [mobile, style, activeId]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSwitcherOpen(false);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);
  useEffect(() => {
    setSwitcherOpen(false);
  }, [location]);
  useEffect(() => {
    // 最近入口（设计方案 §9）：前台窗口的管理端页面按账户记录，供
    // “更多”窗口与下次打开恢复落点。
    if (!user) return;
    const resolution = resolveManagementRoute(location.pathname);
    if (!resolution) return;
    rememberLastPage(
      menuAccountKey(user),
      resolution.applicationId,
      location.pathname + location.search
    );
  }, [location, user]);

  function activate(item: ApplicationWindow, maximize = false) {
    navigate(
      { pathname: item.location.pathname, search: item.location.search, hash: item.location.hash },
      {
        state: maximize
          ? { ...item.location.state, desktopWindowMaximized: true }
          : item.location.state
      }
    );
    setSwitcherOpen(false);
  }
  function showDesktop() {
    setWindows((current) => current.map((item) => ({ ...item, minimized: true })));
    navigate('/desktop');
  }
  function minimize(item: ApplicationWindow) {
    setWindows((current) =>
      current.map((entry) => (entry.id === item.id ? { ...entry, minimized: true } : entry))
    );
    if (item.id !== activeId) return;
    const next = [...windows].reverse().find((entry) => entry.id !== item.id && !entry.minimized);
    if (next) activate(next);
    else navigate('/desktop');
  }
  function close(item: ApplicationWindow) {
    const apply = () => {
      warnings.current.delete(item.id);
      if (item.id === activeId) {
        setClosing(item.id);
        const next = [...windows]
          .reverse()
          .find((entry) => entry.id !== item.id && !entry.minimized);
        if (next) activate(next);
        else navigate('/desktop');
      } else setWindows((current) => current.filter((entry) => entry.id !== item.id));
    };
    const warning = warnings.current.get(item.id);
    if (warning)
      modal.confirm({
        title: `关闭${item.application.name}？`,
        content: warning,
        okText: '关闭窗口',
        cancelText: '继续编辑',
        onOk: apply
      });
    else apply();
  }
  function navigateWindowHistory(item: ApplicationWindow, direction: 'back' | 'forward') {
    const destination = (direction === 'back' ? item.history : item.forwardHistory).at(-1);
    if (!destination) return;
    setWindows((current) =>
      current.map((entry) =>
        entry.id === item.id
          ? {
              ...entry,
              location: destination,
              history:
                direction === 'back'
                  ? entry.history.slice(0, -1)
                  : [...entry.history, entry.location],
              forwardHistory:
                direction === 'forward'
                  ? entry.forwardHistory.slice(0, -1)
                  : [...entry.forwardHistory, entry.location]
            }
          : entry
      )
    );
    navigate(destination.pathname + destination.search + destination.hash, {
      state: destination.state
    });
  }
  function toggleMaximize(id: string) {
    const item = windows.find((entry) => entry.id === id);
    if (item && id !== activeId) activate(item);
    setWindows((current) =>
      current.map((item) => (item.id === id ? { ...item, maximized: !item.maximized } : item))
    );
  }
  function beginDrag(event: ReactPointerEvent<HTMLElement>, item: ApplicationWindow) {
    if (
      mobile ||
      item.maximized ||
      event.button !== 0 ||
      (event.target as HTMLElement).closest(
        'button,a,input,select,textarea,[role=button],[contenteditable=true]'
      )
    )
      return;
    const panel = event.currentTarget.closest<HTMLElement>('.desktop-application-window')!;
    const panelBounds = panel.getBoundingClientRect();
    const desktopBounds = workspace.current!.getBoundingClientRect();
    drag.current = {
      id: item.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: item.x,
      y: item.y,
      left: panelBounds.left - desktopBounds.left,
      top: panelBounds.top - desktopBounds.top,
      width: panelBounds.width
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const bounds = workspace.current?.getBoundingClientRect();
    const left = Math.max(
      0,
      Math.min(
        Math.max(0, (bounds?.width ?? 1200) - current.width),
        current.left + event.clientX - current.startX
      )
    );
    const top = Math.max(
      0,
      Math.min(
        Math.max(0, (bounds?.height ?? 800) - 60),
        current.top + event.clientY - current.startY
      )
    );
    const x = current.x + left - current.left;
    const y = current.y + top - current.top;
    setWindows((items) => items.map((item) => (item.id === current.id ? { ...item, x, y } : item)));
  }
  const innerRoutes = useMemo(() => routes, [routes]);
  const tenantOf = (item: ApplicationWindow) =>
    item.application.scope === 'tenant'
      ? new URLSearchParams(item.location.search).get('tid') || user?.tenantId
      : item.application.scope === 'platform'
        ? undefined
        : user?.tenantId;
  const foregroundTenant = (active && tenantOf(active)) || user?.tenantId;
  const isVisible = (item: ApplicationWindow) =>
    !desktop &&
    !item.minimized &&
    (!(mobile || fullscreen) || item.id === activeId) &&
    (!tenantOf(item) || tenantOf(item) === foregroundTenant);
  const minimized = [...windows].reverse().filter((item) => item.minimized);
  return (
    <div
      ref={workspace}
      className={`desktop-workspace workspace-${style}${active ? ' has-active-window' : ''}${activeId === 'session' ? ' has-collaboration-window' : ''}${fullscreen ? ' has-maximized-window' : ''}`}
    >
      <div
        className="desktop-workspace-home"
        inert={fullscreen || (!desktop && mobile)}
        aria-hidden={fullscreen || (!desktop && mobile)}
      >
        <Activity mode={foregroundTenant === user?.tenantId ? 'visible' : 'hidden'}>
          <DesktopHome
            background={!desktop}
            docked
            composerHidden={activeId === 'session'}
            minimizedApplicationIds={minimized.map((item) => item.id)}
            windowCards={minimized.map((item) => (
              <MinimizedApplicationCard
                key={item.id}
                application={item.application}
                location={item.location}
                hasUnsavedChanges={warnings.current.has(item.id)}
                onRestore={() => activate(item)}
                onClose={() => close(item)}
              />
            ))}
          />
        </Activity>
      </div>
      {windows.map((item, index) => (
        <section
          key={item.id}
          data-window-id={item.id}
          tabIndex={-1}
          className={`desktop-application-window${item.maximized ? ' is-maximized' : ''}${item.id !== activeId ? ' is-background' : ''}`}
          aria-label={`${item.application.name}窗口`}
          hidden={!isVisible(item)}
          data-window-state={
            item.minimized
              ? 'minimized'
              : item.maximized
                ? 'maximized'
                : item.id === activeId
                  ? 'active'
                  : 'background'
          }
          onPointerDownCapture={(event) => {
            if (
              item.id !== activeId &&
              !(event.target as HTMLElement).closest('.desktop-window-controls')
            )
              activate(item);
          }}
          style={{
            zIndex: 30 + index,
            translate: mobile || item.maximized ? undefined : `${item.x}px ${item.y}px`,
            ...(!mobile && !item.maximized && item.width
              ? {
                  width: item.width,
                  height: item.height,
                  right: 'auto',
                  bottom: 'auto',
                  maxWidth: 'calc(100% - 24px)',
                  maxHeight: 'calc(100% - 24px)'
                }
              : {})
          }}
        >
          {!mobile && !item.maximized && (
            <WindowResize
              x={item.x}
              y={item.y}
              onResize={(size) =>
                setWindows((current) =>
                  current.map((entry) =>
                    entry.id === item.id
                      ? {
                          ...entry,
                          x: size.x,
                          y: size.y,
                          width: size.width,
                          height: size.height
                        }
                      : entry
                  )
                )
              }
            />
          )}
          <ApplicationTitlebar
            osStyle={style}
            name={item.application.name}
            logo={<ApplicationGlyph application={item.application} />}
            toolbarRef={titlebarRef(item.id)}
            onPointerDown={(event) => beginDrag(event, item)}
            onPointerMove={moveDrag}
            onPointerUp={() => {
              drag.current = undefined;
            }}
            onPointerCancel={() => {
              drag.current = undefined;
            }}
            onDoubleClick={(event) => {
              if (
                !(event.target as HTMLElement).closest(
                  'button,a,input,select,textarea,[role=button],[contenteditable=true]'
                ) &&
                !mobile
              )
                toggleMaximize(item.id);
            }}
            navigation={
              <button className="window-back-button" aria-label="返回桌面" onClick={showDesktop}>
                <ArrowLeft size={18} />
              </button>
            }
            toolbarNavigation={
              !mobile &&
              !/^\/(settings|profile|center|tenant|market)(\/|$)/.test(item.location.pathname) &&
              (item.history.length > 0 || item.forwardHistory.length > 0) && (
                <>
                  <button
                    type="button"
                    aria-label="返回窗口上一页"
                    disabled={!item.history.length}
                    onClick={() => navigateWindowHistory(item, 'back')}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label="前进窗口下一页"
                    disabled={!item.forwardHistory.length}
                    onClick={() => navigateWindowHistory(item, 'forward')}
                  >
                    <ChevronRight size={16} />
                  </button>
                </>
              )
            }
            controls={
              mobile ? (
                <button
                  type="button"
                  aria-label="切换应用"
                  className="workspace-mobile-apps-button"
                  onClick={() => setSwitcherOpen(true)}
                >
                  <LayoutGrid size={19} />
                </button>
              ) : (
                <div className="desktop-window-controls">
                  <WindowControls
                    style={style}
                    closeLabel={`关闭${item.application.name}窗口`}
                    minimizeLabel={`收起${item.application.name}窗口`}
                    maximizeLabel={item.maximized ? '还原窗口' : '最大化窗口'}
                    maximized={item.maximized}
                    onClose={() => close(item)}
                    onMinimize={() => minimize(item)}
                    onMaximize={() => toggleMaximize(item.id)}
                  />
                </div>
              )
            }
          />
          <div
            className="desktop-window-content"
            inert={item.id !== activeId}
            aria-hidden={item.id !== activeId}
          >
            <Activity mode={isVisible(item) ? 'visible' : 'hidden'}>
              <DesktopWindowProvider
                value={{
                  embedded: true,
                  titlebarElement: titlebarElements[item.id],
                  catalogPreview: uxReview,
                  activateApplication: (id, fallback) => {
                    const running = windows.find((window) => window.id === id);
                    if (running) activate(running, true);
                    else navigate(fallback);
                  },
                  foreground: item.id === activeId,
                  setCloseWarning: (warning) => {
                    if (warning) warnings.current.set(item.id, warning);
                    else warnings.current.delete(item.id);
                  },
                  preservesDestination: (pathname, search) =>
                    (pathname === '/' && !search) ||
                    (Boolean(matchRoutes(innerRoutes, pathname)) &&
                      applicationForLocation({ pathname, search }).id !== item.id)
                }}
              >
                <PageErrorBoundary pageLabel={item.application.name}>
                  <Suspense
                    fallback={
                      <div className="desktop-window-loading" role="status">
                        正在打开{item.application.name}…
                      </div>
                    }
                  >
                    <WindowContent
                      key={item.contentKey}
                      routes={innerRoutes}
                      location={item.location}
                    />
                  </Suspense>
                </PageErrorBoundary>
              </DesktopWindowProvider>
            </Activity>
          </div>
        </section>
      ))}
      {(style === 'web' || style === 'macos' || style === 'windows') && (
        <nav
          className="desktop-application-dock"
          aria-label="桌面应用栏"
          inert={fullscreen}
          aria-hidden={fullscreen}
        >
          <div id="keeco-desktop-dock-actions" className="desktop-dock-actions" />
          <div className="desktop-dock-separator" />
          {desktopApplications
            .filter((application) =>
              [
                'files',
                'knowledge',
                'automation',
                'market',
                'memory',
                'settings',
                'applications'
              ].includes(application.id)
            )
            .map((application) => {
              const running = windows.find((item) => item.id === application.id);
              return (
                <button
                  key={application.id}
                  aria-label={`打开${application.name}`}
                  aria-pressed={activeId === application.id}
                  className={running ? 'is-running' : ''}
                  onClick={() => (running ? activate(running, true) : navigate(application.href))}
                >
                  <ApplicationGlyph application={application} />
                  <span>{application.name}</span>
                  {running && <i aria-label="已打开" />}
                </button>
              );
            })}
          <div id="keeco-desktop-dock-account" className="desktop-dock-account" />
        </nav>
      )}
      {(style === 'web' || style === 'macos' || style === 'windows') && (
        <div
          id="keeco-desktop-dock-overlays"
          className="desktop-dock-overlays"
          inert={fullscreen}
          aria-hidden={fullscreen}
        />
      )}
      <Modal
        open={switcherOpen}
        onCancel={() => setSwitcherOpen(false)}
        footer={null}
        title="应用"
        width={640}
        className="workspace-applications-modal"
      >
        <div className="workspace-applications-grid">
          {desktopApplications.map((application) => {
            const running = windows.find((item) => item.id === application.id);
            return (
              <div key={application.id} className="workspace-application-choice">
                <button
                  onClick={() => {
                    if (running) activate(running, true);
                    else {
                      navigate(application.href);
                      setSwitcherOpen(false);
                    }
                  }}
                >
                  <ApplicationGlyph application={application} />
                  <strong>{application.name}</strong>
                  <small>{running ? '已打开 · 继续工作' : application.description}</small>
                </button>
                {running && (
                  <Button
                    type="text"
                    aria-label={`关闭${application.name}窗口`}
                    icon={<X size={14} />}
                    onClick={() => close(running)}
                  />
                )}
              </div>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}
