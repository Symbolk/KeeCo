import { App, Button, Menu, Button as TextButton } from '@keeco/components/basic';
import { ArrowLeft, PanelLeft, Plus } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { useAppFrame } from './AppFrame';
import {
  appNavItems,
  appNavPlanningCopy,
  appNavSelectedKey,
  isAppSettingsPath,
  settingsReturnPath,
  type AppRootNavItem
} from './appNav';
import { AppSearch, AppSearchButton } from './AppSearch';
import './AppSidebar.css';
import { UserTaskDefaultsSettings } from './UserTaskDefaultsSettings';
import { DesktopUpdateButton } from '../components/DesktopUpdateButton';

export function AppSidebar({
  collapsed,
  onToggle,
  account,
  mobileOpen = false,
  embedded = false,
  onNavigate
}: {
  collapsed: boolean;
  onToggle: () => void;
  account: ReactNode;
  mobileOpen?: boolean;
  embedded?: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const frame = useAppFrame();
  const selectedKey = appNavSelectedKey(location.pathname, location.search);
  const [searchOpen, setSearchOpen] = useState(false);
  const settingsNavHostRef = useRef<HTMLDivElement | null>(null);
  const isSettings = isAppSettingsPath(location.pathname);

  function activateItem(item: AppRootNavItem) {
    if (item.to) {
      navigate(item.to);
      onNavigate?.();
      return;
    }
    if (item.action) {
      message.info(appNavPlanningCopy[item.action]);
      onNavigate?.();
    }
  }

  const menuItems = useMemo(
    () =>
      appNavItems.map((item) => {
        const Icon = item.icon;
        const label = item.to ? (
          <Link to={item.to} aria-label={item.label}>
            {item.label}
          </Link>
        ) : (
          item.label
        );
        return {
          key: item.key,
          icon: <ApplicationGlyph icon={Icon} className="app-app-sidebar-item-icon" size={18} />,
          label
        };
      }),
    [location.pathname, location.search]
  );

  const registerSettingsNavHost = frame?.registerSettingsNavHost;

  useLayoutEffect(() => {
    if (!isSettings) {
      registerSettingsNavHost?.(null);
      return undefined;
    }
    registerSettingsNavHost?.(settingsNavHostRef.current);
    return () => registerSettingsNavHost?.(null);
  }, [isSettings, registerSettingsNavHost]);

  if (isSettings) {
    return (
      <aside
        id="app-app-sidebar"
        className={`app-app-sidebar app-app-sidebar-settings-mode${
          mobileOpen ? ' is-mobile-open' : ''
        }`}
        aria-label="设置导航"
      >
        {!embedded || mobileOpen ? (
          <div className="app-app-sidebar-settings-toolbar">
            {!embedded && (
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                className="app-app-sidebar-back"
                onClick={() => {
                  const state = location.state as { from?: unknown } | null;
                  navigate(settingsReturnPath(state?.from));
                  onNavigate?.();
                }}
                type="text"
              >
                <ArrowLeft size={16} aria-hidden />
                <span>{t('settings.common.backToApp', { defaultValue: '返回应用' })}</span>
              </TextButton>
            )}
            {mobileOpen ? (
              <Button
                className="app-app-sidebar-toggle app-app-sidebar-toggle-end"
                type="text"
                aria-label="收起侧栏"
                aria-expanded
                icon={<PanelLeft size={18} aria-hidden />}
                onClick={() => onNavigate?.()}
              />
            ) : null}
          </div>
        ) : null}
        <div ref={settingsNavHostRef} className="app-app-sidebar-settings-nav-host" />
      </aside>
    );
  }

  return (
    <aside
      id="app-app-sidebar"
      className={`app-app-sidebar${collapsed ? ' is-collapsed' : ''}${
        mobileOpen ? ' is-mobile-open' : ''
      }`}
      aria-label="业务导航"
    >
      <div className={`app-app-sidebar-brand${embedded ? ' is-window-local' : ''}`}>
        <div className="app-app-sidebar-brand-lead">
          <Link
            to="/"
            className="app-app-sidebar-logo"
            aria-label="返回桌面"
            onClick={() => onNavigate?.()}
          >
            {collapsed ? (
              <span className="app-app-sidebar-mark-well">
                <img className="app-app-sidebar-mark" src="/keeco.png" alt="" draggable={false} />
              </span>
            ) : (
              <>
                <img
                  className="app-app-sidebar-lockup app-app-sidebar-lockup-light"
                  src="/logo.svg"
                  alt="KeeCo"
                  draggable={false}
                />
                <img
                  className="app-app-sidebar-lockup app-app-sidebar-lockup-dark"
                  src="/logo-dark.svg"
                  alt=""
                  draggable={false}
                />
              </>
            )}
          </Link>
          {collapsed ? (
            <Button
              className="app-app-sidebar-toggle"
              type="text"
              aria-label="展开侧栏"
              aria-expanded={false}
              icon={<PanelLeft size={18} aria-hidden />}
              onClick={onToggle}
            />
          ) : null}
        </div>
        {collapsed ? null : <AppSearchButton onClick={() => setSearchOpen(true)} />}
        {collapsed ? null : (
          <Button
            className="app-app-sidebar-toggle app-app-sidebar-toggle-end"
            type="text"
            aria-label={mobileOpen ? '收起侧栏' : '折叠侧栏'}
            aria-expanded={!collapsed || mobileOpen}
            icon={<PanelLeft size={18} aria-hidden />}
            onClick={() => {
              if (mobileOpen) {
                onNavigate?.();
                return;
              }
              onToggle();
            }}
          />
        )}
      </div>

      {collapsed ? <AppSearchButton onClick={() => setSearchOpen(true)} /> : null}

      {!embedded && (
        <nav className="app-app-sidebar-nav" aria-label="主要功能入口">
          <Menu
            className="app-app-sidebar-menu"
            mode="inline"
            inlineCollapsed={collapsed}
            inlineIndent={0}
            selectedKeys={selectedKey ? [selectedKey] : []}
            items={menuItems}
            onClick={({ key }) => {
              const item = appNavItems.find((entry) => entry.key === key);
              if (item) activateItem(item);
            }}
          />
        </nav>
      )}

      {frame?.collaborationRail && !collapsed ? (
        <div className="app-app-sidebar-collaborations">
          <div className="app-app-sidebar-collaborations-heading">
            <h2 id="agent-home-recents">最近会话</h2>
            <div className="app-app-sidebar-collaborations-heading-actions">
              {frame.collaborationRailHeadingActions}
              <Button
                className="app-app-sidebar-collaborations-icon"
                type="text"
                aria-label="新会话"
                icon={<Plus size={16} strokeWidth={1.75} aria-hidden />}
                onClick={() => {
                  const item = appNavItems.find((entry) => entry.key === 'session');
                  if (item) activateItem(item);
                }}
              />
            </div>
          </div>
          {frame.collaborationRail}
        </div>
      ) : null}

      {!embedded && (
        <div className="app-app-sidebar-footer">
          <DesktopUpdateButton collapsed={collapsed} />
          {account}
          <UserTaskDefaultsSettings collapsed={collapsed} onNavigate={onNavigate} />
        </div>
      )}
      <AppSearch
        open={searchOpen}
        onOpen={() => setSearchOpen(true)}
        onClose={() => setSearchOpen(false)}
      />
    </aside>
  );
}
