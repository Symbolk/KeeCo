import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { withHostFeature } from '@keeco/components/advanced/HostFeatureBoundary';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useTranslation } from 'react-i18next';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { WindowToolbar } from '@keeco/components/advanced/WindowToolbar';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { Alert, Button, ContentState } from '@keeco/components/basic';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { useRef, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import type { AppNotificationView } from '@keeco/shared/api';
import { useAppNotifications, useMarkAppNotificationRead } from '@keeco/shared/hooks';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import './NotificationsPage.css';

function NotificationsPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  useTranslation();
  const embedded = useDesktopWindow()?.embedded;
  const settingsLayout = useSettingsLayout();
  const signedIn = useSignedIn();
  const [params] = useSearchParams(),
    connectionId = params.get('todoConnectionId') ?? undefined;
  const notifications = useAppNotifications(
    { limit: 20, ...(connectionId ? { connectionId } : {}) },
    { enabled: signedIn, retry: false }
  );
  const markRead = useMarkAppNotificationRead(undefined, connectionId);
  const navigate = useNavigate();
  const items = notifications.data?.data ?? [];
  const [joiningId, setJoiningId] = useState<string>();
  const acting = useRef(false);
  const [actionError, setActionError] = useState<string>();

  async function handleMarkRead(item: AppNotificationView) {
    if (acting.current) return;
    acting.current = true;
    setActionError(undefined);
    setJoiningId(item.id);
    try {
      if (!item.readAt) {
        await markRead.mutateAsync(item.id);
      }
    } catch {
      setActionError(item.id);
    } finally {
      acting.current = false;
      setJoiningId(undefined);
    }
  }

  return (
    <main
      className="app-notifications-page"
      data-control="notifications"
      aria-label={interfaceCopy('通知中心')}
    >
      {((!embedded && !settingsLayout) || connectionId) && (
        <WindowToolbar as="header" className="app-notifications-header">
          <div>
            {!embedded && !settingsLayout && (
              <h1>{connectionId ? '账号待办通知' : interfaceCopy('通知中心')}</h1>
            )}
          </div>
          {connectionId && (
            <Link to={'/?homeView=todos&todoConnectionId=' + encodeURIComponent(connectionId)}>
              返回待办
            </Link>
          )}
        </WindowToolbar>
      )}
      <NotificationList
        signedIn={signedIn}
        items={items}
        loading={notifications.isLoading || notifications.isFetching}
        error={Boolean(notifications.error)}
        joiningId={joiningId}
        actionError={actionError}
        onRetry={() => void notifications.refetch()}
        connectionId={connectionId}
        onAction={(route) => void navigate(route)}
        onMarkRead={(item) => void handleMarkRead(item)}
      />
    </main>
  );
}

function NotificationList({
  signedIn,
  items,
  loading,
  error,
  joiningId,
  actionError,
  onRetry,
  connectionId,
  onAction,
  onMarkRead
}: {
  signedIn: boolean;
  items: AppNotificationView[];
  loading: boolean;
  error: boolean;
  joiningId?: string;
  actionError?: string;
  onRetry: () => void;
  connectionId?: string;
  onAction: (route: string) => void;
  onMarkRead: (item: AppNotificationView) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!signedIn)
    return (
      <ContentState
        layout="fill"
        title={interfaceCopy('登录后查看通知')}
        actions={<Link to="/login">{interfaceCopy('前往登录')}</Link>}
      />
    );
  if (loading && items.length === 0)
    return <ContentState layout="fill" busy title={interfaceCopy('正在加载通知')} />;
  if (error && items.length === 0)
    return (
      <ContentState
        layout="fill"
        tone="error"
        title={interfaceCopy('通知加载失败')}
        actions={
          <Button type="primary" onClick={onRetry}>
            {interfaceCopy('重试')}
          </Button>
        }
      />
    );
  if (items.length === 0)
    return (
      <ContentState
        layout="fill"
        title={interfaceCopy('暂无通知')}
        description={interfaceCopy('任务进展和需要你处理的消息会显示在这里。')}
      />
    );
  return (
    <div className="app-notifications-list" aria-busy={loading}>
      {error ? (
        <Alert
          type="error"
          title={interfaceCopy('通知加载失败')}
          action={
            <Button onClick={onRetry} loading={loading}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      ) : null}
      {items.map((item) => {
        const route = notificationRoute(item.actionRoute, connectionId);
        return (
          <article className="app-notifications-row" key={item.id} data-read={Boolean(item.readAt)}>
            <span className={`app-notifications-dot is-${item.level}`} aria-hidden="true" />
            <strong>{item.title}</strong>
            {item.body ? <span>{item.body}</span> : null}
            <div className="app-notifications-actions">
              <small>{formatShortDateTime(item.createdAt)}</small>
              {item.actionLabel && route ? (
                <Button size="small" type="link" onClick={() => onAction(route)}>
                  {item.actionLabel}
                </Button>
              ) : null}
              <Button
                size="small"
                type="text"
                loading={joiningId === item.id}
                disabled={Boolean(item.readAt || (joiningId && joiningId !== item.id))}
                onClick={() => onMarkRead(item)}
              >
                {interfaceCopy(item.readAt ? '已读' : '标记已读')}
              </Button>
            </div>
            {actionError === item.id ? (
              <StatusNotice
                as="span"
                tone="error"
                className="app-notifications-action-error"
                role="alert"
              >
                {interfaceCopy('标记已读失败，请重试')}
              </StatusNotice>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

function notificationRoute(route: string, connectionId?: string): string | undefined {
  if (
    !route.startsWith('/') ||
    route.startsWith('//') ||
    route.includes('\\') ||
    [...route].some((character) => character.charCodeAt(0) <= 32)
  )
    return;
  if (!connectionId) return route;
  const target = new URL(route, window.location.origin);
  if (target.pathname !== '/' || target.searchParams.get('homeView') !== 'todos') return;
  target.searchParams.set('todoConnectionId', connectionId);
  return target.pathname + target.search + target.hash;
}

function formatShortDateTime(value: string | undefined): string {
  if (!value) return '暂无记录';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '暂无记录';
  return new Intl.DateTimeFormat(interfaceLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

export default withHostFeature(NotificationsPage, 'notifications');
