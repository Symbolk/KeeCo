import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { LogOut, Menu } from 'lucide-react';
import { App, Button, NameAvatar, Popover } from '@keeco/components/basic';
import {
  SidebarLink,
  SidebarMenuButton,
  SidebarRailButton
} from '@keeco/components/advanced/SidebarNavigation';
import { useAuth } from '@keeco/shared/auth';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { useAppNotifications } from '@keeco/shared/hooks';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useManagementScopes } from '../../shared/auth/useManagementScopes';
import { useHostFeature } from '../../shared/host/useHostFeature';
import './WorkspaceAccountMenu.css';

export function WorkspaceAccountMenu({
  rail = false,
  beforeNavigate
}: {
  rail?: boolean;
  beforeNavigate?: () => boolean;
}) {
  const Trigger = rail ? SidebarRailButton : Button;
  useInterfaceLanguage();
  const { user, status, logout } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const { modal } = App.useApp();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const signedIn = status === 'authenticated';
  const localOwner = user?.kind === 'local-owner';
  const management = useManagementScopes(user);
  const hasConsole = management.scopes.some((scope) => Boolean(scope.tenantId));
  const hasPlatform = management.scopes.some((scope) => !scope.tenantId);
  const menuLabel = localOwner ? interfaceCopy('应用菜单') : interfaceCopy('账户菜单');
  const hasNotifications = useHostFeature('notifications');
  const notifications = useAppNotifications(
    { limit: 20 },
    { enabled: signedIn && hasNotifications, retry: false }
  );
  const unread = notifications.data?.data.some((item) => !item.readAt);
  useEffect(() => setOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(
      () => menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(),
      0
    );
    return () => window.clearTimeout(timer);
  }, [open]);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="rightBottom"
      arrow={false}
      content={
        <div
          ref={menu}
          id={id}
          className="workspace-account-menu"
          role="menu"
          aria-label={menuLabel}
          onClickCapture={(event) => {
            const link = event.target instanceof Element ? event.target.closest('a') : null;
            if (
              link &&
              link.target !== '_blank' &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey &&
              beforeNavigate?.() === false
            ) {
              event.preventDefault();
              return;
            }
            if (link) setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const items = [
                ...event.currentTarget.querySelectorAll<HTMLElement>(
                  '[role="menuitem"]:not(:disabled):not([aria-disabled="true"])'
                )
              ];
              const index = items.indexOf(document.activeElement as HTMLElement);
              items[
                (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
              ]?.focus();
            }
          }}
        >
          {localOwner ? (
            <SidebarLink
              kind="menu"
              to="/profile/devices"
              role="menuitem"
              className="workspace-account-identity"
            >
              <spectrumIcons.desktop size={24} />
              <strong>{user.deviceName || interfaceCopy('本机设备')}</strong>
            </SidebarLink>
          ) : (
            <SidebarLink
              kind="menu"
              to="/profile"
              role="menuitem"
              className="workspace-account-identity"
            >
              <NameAvatar fullText={user?.name} fallbackText="K" size={36} />
              <strong>{user?.name || interfaceCopy('我的账号')}</strong>
            </SidebarLink>
          )}
          <SidebarLink
            kind="menu"
            to="/settings"
            state={{ settingsReturnTo: location.pathname + location.search + location.hash }}
            role="menuitem"
          >
            <spectrumIcons.settings size={24} />
            <span>{interfaceCopy('设置')}</span>
          </SidebarLink>
          {localOwner && (
            <SidebarLink kind="menu" to="/profile/connections" role="menuitem">
              <spectrumIcons.connection size={24} />
              <span>{interfaceCopy('连接')}</span>
            </SidebarLink>
          )}
          {hasConsole && (
            <SidebarLink kind="menu" to="/console" role="menuitem">
              <spectrumIcons.workspace size={24} />
              <span>{interfaceCopy('控制台')}</span>
            </SidebarLink>
          )}
          {hasPlatform && (
            <SidebarLink kind="menu" to="/platform" role="menuitem">
              <spectrumIcons.shield size={24} />
              <span>{interfaceCopy('平台管理')}</span>
            </SidebarLink>
          )}
          {management.loading && (
            <SidebarMenuButton role="menuitem" loading disabled>
              {interfaceCopy('读取管理权限')}
            </SidebarMenuButton>
          )}
          {management.error && (
            <SidebarMenuButton role="menuitem" onClick={management.reload}>
              {interfaceCopy('重新读取管理权限')}
            </SidebarMenuButton>
          )}
          <SidebarLink kind="menu" to="/notifications" role="menuitem" data-control="notifications">
            <spectrumIcons.notification size={24} />
            <span>{interfaceCopy('通知')}</span>
            {unread && (
              <span className="workspace-account-unread-label">{interfaceCopy('未读')}</span>
            )}
          </SidebarLink>
          <SidebarLink kind="menu" to="/docs/app/" target="_blank" rel="noreferrer" role="menuitem">
            <spectrumIcons.document size={24} />
            <span>{interfaceCopy('帮助')}</span>
          </SidebarLink>
          {!localOwner &&
            (signedIn ? (
              <SidebarMenuButton
                type="text"
                danger
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  modal.confirm({
                    title: interfaceCopy('退出登录'),
                    content: interfaceCopy('确定退出当前账号？'),
                    okText: interfaceCopy('退出登录'),
                    cancelText: interfaceCopy('取消'),
                    onOk: logout
                  });
                }}
              >
                <LogOut size={24} aria-hidden />
                <span>{interfaceCopy('退出登录')}</span>
              </SidebarMenuButton>
            ) : (
              <SidebarMenuButton
                type="text"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  requestLogin('manual');
                }}
              >
                <spectrumIcons.profile size={24} />
                <span>{interfaceCopy('登录 KeeCo')}</span>
              </SidebarMenuButton>
            ))}
        </div>
      }
    >
      <Trigger
        ref={trigger}
        type="text"
        className="workspace-account-trigger"
        aria-label={unread ? `${menuLabel}，${interfaceCopy('未读')}` : menuLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onKeyDown={(event) => {
          if (open && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {localOwner ? (
          <Menu size={24} aria-hidden />
        ) : (
          <NameAvatar fullText={user?.name} fallbackText="K" size={rail ? 24 : 32} />
        )}
        {rail && <span>{interfaceCopy(localOwner ? '菜单' : '我的')}</span>}
        {unread && <span className="workspace-account-unread-dot" aria-hidden="true" />}
      </Trigger>
    </Popover>
  );
}
