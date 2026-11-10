import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { applicationCatalog } from '../../shared/applications/catalog';
import { WindowToolbar } from '@keeco/components/advanced/WindowToolbar';
import { useLayoutEffect, useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { PanelLeftClose } from 'lucide-react';
import { ContentState } from '@keeco/components/basic';
import { beginActiveTenantScope, clearTenantScopedCache } from '@keeco/shared/api';
import { LOGIN_CONTINUE_PATH, useAuth } from '@keeco/shared/auth';
import { hasManagementSurface } from '../../shared/auth/productSurface';
import { defaultApplicationForScope, resolveManagementRoute } from '../../shared/menu/resolve';
import { menuApplicationById } from '../../shared/menu/registry';
import { isPageAccessible, pagesForHost, visiblePages } from '../../shared/menu/visibility';
import { pageLocation } from '../../shared/menu/preferences';
import type {
  ApplicationPage,
  DesktopMenuApplication,
  ManagementScope
} from '../../shared/menu/types';
import { useAdminRouteQuery } from '../../admin/routing';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { ApplicationGlyph } from './applications';
import './ManagementAppShell.css';
import { useAccountConnection } from '../../shared/hooks/useAccountConnection';

/**
 * 桌面宿主里的管理端窗口外壳（2026-09-30 设计方案 §5）：应用内左侧小菜单
 * （208–240px，可折叠）+ 内容区；侧栏底部是“更多”窗口入口。外壳本身不做
 * 权限判断——可见小菜单来自统一注册表的授权投影，页面守卫仍在各子路由上，
 * 与旧管理站外壳共用同一份页面表。
 */

const SCOPE_TITLES: Record<ManagementScope, string> = {
  get tenant() {
    return interfaceCopy('控制台');
  },
  get platform() {
    return interfaceCopy('平台管理');
  },
  get personal() {
    return interfaceCopy('个人中心');
  }
};

export default function ManagementAppShell({
  scope,
  catalogPreview = false
}: {
  scope: ManagementScope;
  catalogPreview?: boolean;
}) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const connection = useAccountConnection({
    enabled: scope === 'personal' && Boolean(user) && !catalogPreview
  });
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const windowContext = useDesktopWindow();
  const mobile = useCompactViewport();
  const { tid: routeTenantId } = useAdminRouteQuery();
  const [collapsed, setCollapsed] = useState(false);

  const tenantId = scope === 'tenant' ? routeTenantId || user?.tenantId || '' : '';
  const accessContext = {
    managementEnabled: hasManagementSurface(user),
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
      ? pagesForHost(application)
      : visiblePages(application, accessContext).filter(
          (page) =>
            scope !== 'personal' ||
            connection.data?.mode !== 'local' ||
            !['token', 'billing'].includes(page.id)
        )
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
    <ContentState
      layout="fill"
      title={activePage?.label ?? interfaceCopy('应用菜单')}
      description={interfaceCopy('当前账号没有此页面的业务访问权限。')}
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
    <ControlButton
      htmlType="button"
      className="management-shell-more"
      onClick={() => navigate('/')}
      title={interfaceCopy('返回首页')}
    >
      <applicationCatalog.desktop.icon size={16} aria-hidden="true" />
      {!collapsed && <span>{interfaceCopy('返回首页')}</span>}
    </ControlButton>
  );
  const collapseToggle = (
    <ControlButton
      htmlType="button"
      className="management-shell-collapse"
      onClick={() => setCollapsed((value) => !value)}
      aria-expanded={!collapsed}
      title={collapsed ? interfaceCopy('展开侧栏') : interfaceCopy('收起侧栏')}
    >
      <PanelLeftClose size={16} aria-hidden="true" />
      {!collapsed && <span>{interfaceCopy('收起侧栏')}</span>}
    </ControlButton>
  );
  const shellFoot = !windowContext?.embedded && (
    <div className="management-shell-foot">
      {!windowContext?.embedded && collapseToggle}
      {menuOpen}
    </div>
  );

  // The desktop window already supplies the title and global app navigation.
  // A single-page app has no secondary destinations to put in a sidebar.
  if (windowContext?.embedded && pages.length <= 1) {
    return (
      <div className="management-shell" data-scope={scope}>
        <section className="management-shell-body">{content}</section>
      </div>
    );
  }

  if (!application || pages.length === 0) {
    // 没有任何可访问小菜单（例如缺租户上下文）：保留内容区给子路由
    // 自己的守卫/空态，侧栏保留返回首页入口。
    return (
      <div className={`management-shell${collapsed ? ' is-collapsed' : ''}`} data-scope={scope}>
        <aside className="management-shell-side">
          {!windowContext?.embedded && <ShellHeader scope={scope} collapsed={collapsed} />}
          {shellFoot}
        </aside>
        <section className="management-shell-body">{content}</section>
      </div>
    );
  }

  return (
    <div className={`management-shell${collapsed ? ' is-collapsed' : ''}`} data-scope={scope}>
      {windowContext?.embedded && !mobile && (
        <WindowToolbar className="management-window-toolbar">
          <>
            <ControlButton
              htmlType="button"
              aria-label={collapsed ? interfaceCopy('展开侧栏') : interfaceCopy('收起侧栏')}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((value) => !value)}
            >
              <PanelLeftClose size={16} aria-hidden="true" />
            </ControlButton>
          </>
        </WindowToolbar>
      )}
      <aside className="management-shell-side">
        {!windowContext?.embedded && (
          <ShellHeader scope={scope} application={application} collapsed={collapsed} />
        )}
        <nav
          className="management-shell-nav"
          aria-label={interfaceCopy('{{v0}}菜单', { v0: application.name })}
        >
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
                    <span className="management-shell-pending" aria-label={interfaceCopy('待接通')}>
                      {interfaceCopy('待接通')}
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
  useInterfaceLanguage();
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
          {title !== SCOPE_TITLES[scope] && <small>{SCOPE_TITLES[scope]}</small>}
        </span>
      )}
    </div>
  );
}
