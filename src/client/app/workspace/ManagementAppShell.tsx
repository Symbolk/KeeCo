import { applicationCatalog } from '../../shared/applications/catalog';
import { WindowToolbar } from '../../shared/workspace/WindowToolbar';
import { useLayoutEffect, useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { PanelLeftClose } from 'lucide-react';
import { Result } from 'antd';
import { beginActiveTenantScope, clearTenantScopedCache } from '@tlaic/shared/api';
import { LOGIN_CONTINUE_PATH, useAuth } from '@tlaic/shared/auth';
import { defaultApplicationForScope, resolveManagementRoute } from '../../shared/menu/resolve';
import { menuApplicationById } from '../../shared/menu/registry';
import { isPageAccessible, visiblePages } from '../../shared/menu/visibility';
import { pageLocation } from '../../shared/menu/preferences';
import type {
  ApplicationPage,
  DesktopMenuApplication,
  ManagementScope
} from '../../shared/menu/types';
import { useAdminRouteQuery } from '../../admin/routing';
import { useDesktopWindow } from '../../shared/workspace/DesktopWindowContext';
import { ApplicationGlyph } from './applications';
import './ManagementAppShell.css';

/**
 * 桌面宿主里的管理端窗口外壳（2026-09-30 设计方案 §5）：应用内左侧小菜单
 * （208–240px，可折叠）+ 内容区；侧栏底部是“更多”窗口入口。外壳本身不做
 * 权限判断——可见小菜单来自统一注册表的授权投影，页面守卫仍在各子路由上，
 * 与旧管理站外壳共用同一份页面表。
 */

const SCOPE_TITLES: Record<ManagementScope, string> = {
  tenant: '控制台',
  platform: '平台管理',
  personal: '个人中心'
};

export default function ManagementAppShell({
  scope,
  catalogPreview = false
}: {
  scope: ManagementScope;
  catalogPreview?: boolean;
}) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const windowContext = useDesktopWindow();
  const { tid: routeTenantId } = useAdminRouteQuery();
  const [collapsed, setCollapsed] = useState(false);

  const tenantId = scope === 'tenant' ? routeTenantId || user?.tenantId || '' : '';
  const accessContext = {
    signedIn: Boolean(user),
    roles: user?.roles ?? [],
    tenantId: tenantId || undefined
  };

  // 当前窗口托管的大菜单：优先按窗口内位置解析，未命中（已下线页等）回落
  // 到该范围的默认应用。
  const resolution = resolveManagementRoute(location.pathname);
  const application: DesktopMenuApplication | undefined = resolution
    ? menuApplicationById(resolution.applicationId)
    : menuApplicationById(defaultApplicationForScope(scope));
  const pages: ApplicationPage[] = application
    ? catalogPreview
      ? application.pages
      : visiblePages(application, accessContext)
    : [];
  const activePageId =
    resolution && application && resolution.applicationId === application.id
      ? resolution.pageId
      : pages[0]?.id;
  const activePage = pages.find((page) => page.id === activePageId);
  const previewRestricted =
    catalogPreview &&
    (!application || !activePage || !isPageAccessible(activePage, application, accessContext));
  const content = previewRestricted ? (
    <Result
      status="info"
      title={activePage?.label ?? '应用菜单'}
      subTitle="当前账号没有此页面的业务访问权限。可继续切换左侧菜单和调整窗口；业务内容需使用有权限的账号访问。"
    />
  ) : (
    <Outlet />
  );

  // 只有前台窗口允许绑定全局租户作用域：桌面宿主同时挂多个窗口时，后台
  // 窗口不参与作用域竞争（过渡实现，ADR-05 落地后改为显式请求作用域）。
  const foreground = !windowContext || windowContext.foreground !== false;
  useLayoutEffect(() => {
    if (scope !== 'tenant' || !tenantId || !foreground || previewRestricted) return;
    const bound = beginActiveTenantScope(tenantId);
    if (bound.changed) {
      clearTenantScopedCache(qc);
    }
    return bound.release;
  }, [foreground, qc, scope, tenantId, previewRestricted]);

  if (user?.passwordChangeRequired) {
    return <Navigate to={LOGIN_CONTINUE_PATH} replace />;
  }

  const menuOpen = (
    <button
      type="button"
      className="management-shell-more"
      onClick={() => navigate('/applications')}
      title={applicationCatalog.applications.name}
    >
      <applicationCatalog.applications.icon size={16} aria-hidden="true" />
      {!collapsed && <span>{applicationCatalog.applications.name}</span>}
    </button>
  );
  const collapseToggle = (
    <button
      type="button"
      className="management-shell-collapse"
      onClick={() => setCollapsed((value) => !value)}
      aria-expanded={!collapsed}
      title={collapsed ? '展开侧栏' : '收起侧栏'}
    >
      <PanelLeftClose size={16} aria-hidden="true" />
      {!collapsed && <span>收起侧栏</span>}
    </button>
  );
  const shellFoot = (
    <div className="management-shell-foot">
      {collapseToggle}
      {menuOpen}
    </div>
  );

  if (!application || pages.length === 0) {
    // 没有任何可访问小菜单（例如缺租户上下文）：保留内容区给子路由
    // 自己的守卫/空态，侧栏只留“更多”窗口入口。
    return (
      <div className={`management-shell${collapsed ? ' is-collapsed' : ''}`} data-scope={scope}>
        <aside className="management-shell-side">
          <ShellHeader scope={scope} collapsed={collapsed} />
          {shellFoot}
        </aside>
        <section className="management-shell-body">{content}</section>
      </div>
    );
  }

  return (
    <div className={`management-shell${collapsed ? ' is-collapsed' : ''}`} data-scope={scope}>
      {windowContext?.embedded && (
        <WindowToolbar className="management-window-toolbar">
          <>
            <button
              type="button"
              aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((value) => !value)}
            >
              <PanelLeftClose size={16} aria-hidden="true" />
            </button>
            <strong>{activePage?.label ?? application.name}</strong>
          </>
        </WindowToolbar>
      )}
      <aside className="management-shell-side">
        <ShellHeader scope={scope} application={application} collapsed={collapsed} />
        <nav className="management-shell-nav" aria-label={`${application.name}菜单`}>
          <ul>
            {pages.map((page) => (
              <li key={page.id}>
                <NavLink
                  to={pageLocation(application, page, tenantId || undefined)}
                  className={() =>
                    page.id === activePageId
                      ? 'management-shell-link is-active'
                      : 'management-shell-link'
                  }
                  title={collapsed ? page.label : undefined}
                >
                  <span className="management-shell-link-label">{page.label}</span>
                  {page.pending && (
                    <span className="management-shell-pending" aria-label="待接通">
                      待接通
                    </span>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        {shellFoot}
      </aside>
      <section className="management-shell-body">{content}</section>
    </div>
  );
}

function ShellHeader({
  scope,
  application,
  collapsed
}: {
  scope: ManagementScope;
  application?: DesktopMenuApplication;
  collapsed: boolean;
}) {
  const title = application?.name ?? SCOPE_TITLES[scope];
  return (
    <div className="management-shell-head" title={title}>
      {application && (
        <ApplicationGlyph
          application={{
            id: application.id,
            name: application.name,
            description: application.description,
            href: '',
            glyph: application.icon
          }}
          className="management-shell-head-icon"
        />
      )}
      {!collapsed && (
        <span className="management-shell-head-text">
          <strong>{title}</strong>
          <small>{SCOPE_TITLES[scope]}</small>
        </span>
      )}
    </div>
  );
}
