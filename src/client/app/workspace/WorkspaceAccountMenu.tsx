import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Bell,
  CircleHelp,
  LogOut,
  Settings2,
  UserRound,
  Monitor,
  Link2,
  Menu,
  Gauge,
  ShieldCheck
} from 'lucide-react';
import { App, Button, NameAvatar, Popover } from '@keeco/components/basic';
import { SidebarRailButton } from '@keeco/components/advanced/SidebarNavigation';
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
            <Link to="/profile/devices" role="menuitem" className="workspace-account-identity">
              <Monitor size={18} />
              <strong>{user.deviceName || interfaceCopy('本机设备')}</strong>
            </Link>
          ) : (
            <Link to="/profile" role="menuitem" className="workspace-account-identity">
              <NameAvatar fullText={user?.name} fallbackText="K" size={36} />
              <strong>{user?.name || interfaceCopy('我的账号')}</strong>
            </Link>
          )}
          <Link
            to="/settings"
            state={{ settingsReturnTo: location.pathname + location.search + location.hash }}
            role="menuitem"
          >
            <Settings2 size={18} />
            <span>{interfaceCopy('设置')}</span>
          </Link>
          {localOwner && (
            <Link to="/profile/connections" role="menuitem">
              <Link2 size={18} />
              <span>{interfaceCopy('连接')}</span>
            </Link>
          )}
          {hasConsole && (
            <Link to="/console" role="menuitem">
              <Gauge size={18} />
              <span>{interfaceCopy('控制台')}</span>
            </Link>
          )}
          {hasPlatform && (
            <Link to="/platform" role="menuitem">
              <ShieldCheck size={18} />
              <span>{interfaceCopy('平台管理')}</span>
            </Link>
          )}
          {management.loading && (
            <Button role="menuitem" className="workspace-account-item" loading disabled>
              {interfaceCopy('读取管理权限')}
            </Button>
          )}
          {management.error && (
            <Button role="menuitem" className="workspace-account-item" onClick={management.reload}>
              {interfaceCopy('重新读取管理权限')}
            </Button>
          )}
          <Link to="/notifications" role="menuitem" data-control="notifications">
            <Bell size={18} />
            <span>{interfaceCopy('通知')}</span>
            {unread && (
              <span className="workspace-account-unread-label">{interfaceCopy('未读')}</span>
            )}
          </Link>
          <Button
            href="/docs/app/"
            target="_blank"
            rel="noreferrer"
            role="menuitem"
            className="workspace-account-item"
          >
            <CircleHelp size={18} />
            <span>{interfaceCopy('帮助')}</span>
          </Button>
          {!localOwner &&
            (signedIn ? (
              <Button
                type="text"
                danger
                role="menuitem"
                className="workspace-account-item"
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
                <LogOut size={18} />
                <span>{interfaceCopy('退出登录')}</span>
              </Button>
            ) : (
              <Button
                type="text"
                role="menuitem"
                className="workspace-account-item"
                onClick={() => {
                  setOpen(false);
                  requestLogin('manual');
                }}
              >
                <UserRound size={18} />
                <span>{interfaceCopy('登录 KeeCo')}</span>
              </Button>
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
          <Menu size={20} />
        ) : (
          <NameAvatar fullText={user?.name} fallbackText="K" size={32} />
        )}
        {unread && <span className="workspace-account-unread-dot" aria-hidden="true" />}
      </Trigger>
    </Popover>
  );
}
