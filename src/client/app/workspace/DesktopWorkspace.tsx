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
import { ArrowLeft, ChevronLeft, Home, LayoutGrid, X } from 'lucide-react';
import {
  Link,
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
import DesktopHome from '../desktop/DesktopHome';
import {
  ApplicationIcon,
  applicationForLocation,
  desktopApplications,
  type DesktopApplication
} from './applications';
import { DesktopWindowProvider } from '../../shared/workspace/DesktopWindowContext';
import { WindowControls } from '../../shared/ui/WindowControls';
import './DesktopWorkspace.css';

interface ApplicationWindow {
  id: string;
  application: DesktopApplication;
  location: Location;
  history: Location[];
  maximized: boolean;
  x: number;
  y: number;
}
function WindowContent({ routes, location }: { routes: RouteObject[]; location: Location }) {
  return useRoutes(routes, location);
}
function routeKey(location: Location) {
  return location.pathname + location.search + location.hash;
}
function synchronize(windows: ApplicationWindow[], location: Location): ApplicationWindow[] {
  if (isDesktopHome(location)) return windows;
  const application = applicationForLocation(location);
  const previous = windows.find((item) => item.id === application.id);
  if (previous?.location.key === location.key) return windows;
  const next: ApplicationWindow = previous
    ? {
        ...previous,
        location,
        history:
          routeKey(previous.location) === routeKey(location)
            ? previous.history
            : [...previous.history.slice(-19), previous.location]
      }
    : { id: application.id, application, location, history: [], maximized: false, x: 0, y: 0 };
  return previous ? windows.map((item) => (item.id === next.id ? next : item)) : [...windows, next];
}

export default function DesktopWorkspace({ routes }: { routes: RouteObject[] }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, status } = useAuth();
  const { modal } = App.useApp();
  const { style, compact } = useDesktopStyle();
  const [windows, setWindows] = useState<ApplicationWindow[]>(() => synchronize([], location));
  const [lastLocation, setLastLocation] = useState(location);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [closing, setClosing] = useState<string>();
  const warnings = useRef(new Map<string, string>());
  const identity = user ? `${user.tenantId}:${user.id}` : null;
  const previousIdentity = useRef(identity);
  const desktop = isDesktopHome(location);
  const activeId = desktop ? undefined : applicationForLocation(location).id;
  const active = windows.find((item) => item.id === activeId);
  const mobile = compact || style === 'ios' || style === 'android';
  const workspace = useRef<HTMLDivElement>(null);
  const drag = useRef<
    | { id: string; pointerId: number; startX: number; startY: number; x: number; y: number }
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
    if (previousIdentity.current && previousIdentity.current !== identity) {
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

  function activate(item: ApplicationWindow) {
    navigate(
      { pathname: item.location.pathname, search: item.location.search, hash: item.location.hash },
      { state: item.location.state }
    );
    setSwitcherOpen(false);
  }
  function close(item: ApplicationWindow) {
    const apply = () => {
      warnings.current.delete(item.id);
      if (item.id === activeId) {
        setClosing(item.id);
        navigate('/');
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
  function toggleMaximize(id: string) {
    setWindows((current) =>
      current.map((item) =>
        item.id === id ? { ...item, maximized: !item.maximized, x: 0, y: 0 } : item
      )
    );
  }
  function beginDrag(event: ReactPointerEvent<HTMLElement>, item: ApplicationWindow) {
    if (
      mobile ||
      item.maximized ||
      event.button !== 0 ||
      (event.target as HTMLElement).closest('button,a')
    )
      return;
    drag.current = {
      id: item.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: item.x,
      y: item.y
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const bounds = workspace.current?.getBoundingClientRect();
    const limitX = Math.max(0, ((bounds?.width ?? 1200) - 640) / 2);
    const limitY = Math.max(0, (bounds?.height ?? 800) - 180);
    const x = Math.max(-limitX, Math.min(limitX, current.x + event.clientX - current.startX));
    const y = Math.max(-28, Math.min(limitY, current.y + event.clientY - current.startY));
    setWindows((items) => items.map((item) => (item.id === current.id ? { ...item, x, y } : item)));
  }
  const innerRoutes = useMemo(() => routes, [routes]);
  return (
    <div
      ref={workspace}
      className={`desktop-workspace workspace-${style}${active ? ' has-active-window' : ''}`}
    >
      <div className="desktop-workspace-home" inert={!desktop} aria-hidden={!desktop}>
        <DesktopHome />
      </div>
      {windows.length > 0 && (
        <header className="desktop-workspace-switchbar">
          <Link to="/" className="workspace-home-button" aria-label="显示桌面">
            <Home size={17} />
            <span>桌面</span>
          </Link>
          <nav aria-label="已打开的应用" className="workspace-open-apps">
            {windows.map((item) => (
              <button
                key={item.id}
                onClick={() => activate(item)}
                aria-pressed={item.id === activeId}
                title={item.application.name}
              >
                <ApplicationIcon index={item.application.artwork} />
                <span>{item.application.name}</span>
              </button>
            ))}
          </nav>
          <button
            className="workspace-apps-button"
            onClick={() => setSwitcherOpen(true)}
            aria-label="切换应用"
          >
            <LayoutGrid size={18} />
            <span>应用</span>
          </button>
        </header>
      )}
      {windows.map((item) => (
        <section
          key={item.id}
          data-window-id={item.id}
          tabIndex={-1}
          className={`desktop-application-window${item.maximized ? ' is-maximized' : ''}`}
          aria-label={`${item.application.name}窗口`}
          hidden={item.id !== activeId}
          style={{ translate: mobile || item.maximized ? undefined : `${item.x}px ${item.y}px` }}
        >
          <header
            className="desktop-window-titlebar"
            onPointerDown={(event) => beginDrag(event, item)}
            onPointerMove={moveDrag}
            onPointerUp={() => {
              drag.current = undefined;
            }}
            onPointerCancel={() => {
              drag.current = undefined;
            }}
            onDoubleClick={(event) => {
              if (!(event.target as HTMLElement).closest('button,a') && !mobile)
                toggleMaximize(item.id);
            }}
          >
            <button
              className="window-back-button"
              aria-label="返回桌面"
              onClick={() => navigate('/')}
            >
              <ArrowLeft size={18} />
            </button>
            <ApplicationIcon index={item.application.artwork} />
            <strong>{item.application.name}</strong>
            <span className="desktop-window-context">KeeCo 工作空间</span>
            <div className="desktop-window-controls">
              {item.history.length > 0 && (
                <button
                  aria-label="返回窗口上一页"
                  onClick={() => {
                    const previous = item.history.at(-1)!;
                    setWindows((current) =>
                      current.map((entry) =>
                        entry.id === item.id
                          ? { ...entry, history: entry.history.slice(0, -1), location: previous }
                          : entry
                      )
                    );
                    navigate(previous.pathname + previous.search + previous.hash, {
                      state: previous.state
                    });
                  }}
                >
                  <ChevronLeft size={16} />
                </button>
              )}
              <WindowControls
                style={style}
                closeLabel={`关闭${item.application.name}窗口`}
                minimizeLabel={`收起${item.application.name}窗口`}
                maximizeLabel={item.maximized ? '还原窗口' : '最大化窗口'}
                maximized={item.maximized}
                onClose={() => close(item)}
                onMinimize={() => navigate('/')}
                onMaximize={
                  style === 'ios' || style === 'android' ? undefined : () => toggleMaximize(item.id)
                }
              />
            </div>
          </header>
          <div className="desktop-window-content">
            <Activity mode={item.id === activeId ? 'visible' : 'hidden'}>
              <DesktopWindowProvider
                value={{
                  embedded: true,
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
                    <WindowContent routes={innerRoutes} location={item.location} />
                  </Suspense>
                </PageErrorBoundary>
              </DesktopWindowProvider>
            </Activity>
          </div>
        </section>
      ))}
      {style === 'macos' && (
        <nav className="desktop-application-dock" aria-label="桌面应用栏">
          <Link to="/" className="desktop-dock-home" aria-label="显示桌面">
            <img src="/keeco.png" alt="" />
            <span>桌面</span>
          </Link>
          <div className="desktop-dock-separator" />
          {desktopApplications
            .filter((application) =>
              [
                'files',
                'knowledge',
                'collaboration',
                'agents',
                'matters',
                'market',
                'memory',
                'settings'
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
                  onClick={() => (running ? activate(running) : navigate(application.href))}
                >
                  <ApplicationIcon index={application.artwork} />
                  <span>{application.name}</span>
                  {running && <i aria-label="已打开" />}
                </button>
              );
            })}
        </nav>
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
                    if (running) activate(running);
                    else {
                      navigate(application.href);
                      setSwitcherOpen(false);
                    }
                  }}
                >
                  <ApplicationIcon index={application.artwork} />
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
