import { withHostFeature } from '@keeco/shared/host/HostFeatureBoundary';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useTranslation } from 'react-i18next';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { WindowToolbar } from '@keeco/components/advanced/WindowToolbar';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { Alert, Button, Spin } from '@keeco/components/basic';
import { Bell } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AppNotificationView } from '@keeco/shared/api';
import { useAppNotifications, useMarkAppNotificationRead } from '@keeco/shared/hooks';
import { SettingsSectionPanel } from '@keeco/components/advanced';
import { useSignedIn } from '../guestAccess';
import './NotificationsPage.css';

function NotificationsPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  useTranslation();
  const embedded = useDesktopWindow()?.embedded;
  const signedIn = useSignedIn();
  const notifications = useAppNotifications({ limit: 20 }, { enabled: signedIn, retry: false });
  const markRead = useMarkAppNotificationRead();
  const navigate = useNavigate();
  const items = notifications.data?.data ?? [];
  const [joiningId, setJoiningId] = useState<string>();
  const acting = useRef(false);
  const [actionError, setActionError] = useState<string>();

  // Translated invites navigate to the unified session (LegacySessionRedirect
  // resolves ?cid=): the roster there is the membership authority — the retired
  // aggregate's join never minted anything, so nothing is lost by not calling it.
  async function handleAction(item: AppNotificationView) {
    if (acting.current) return;
    acting.current = true;
    setActionError(undefined);
    setJoiningId(item.id);
    try {
      if (!item.readAt) {
        await markRead.mutateAsync(item.id);
      }
      navigate(item.actionRoute);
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
      <WindowToolbar as="header" className="app-notifications-header">
        <div>{!embedded && <h1>{interfaceCopy('通知中心')}</h1>}</div>
        {signedIn ? <span>{interfaceCopy('{{v0}} 条最近通知', { v0: items.length })}</span> : null}
      </WindowToolbar>
      <SettingsSectionPanel title={interfaceCopy('最近通知')}>
        <NotificationList
          signedIn={signedIn}
          items={items}
          loading={notifications.isLoading || notifications.isFetching}
          error={Boolean(notifications.error)}
          joiningId={joiningId}
          actionError={actionError}
          onRetry={() => void notifications.refetch()}
          onAction={(item) => void handleAction(item)}
        />
      </SettingsSectionPanel>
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
  onAction
}: {
  signedIn: boolean;
  items: AppNotificationView[];
  loading: boolean;
  error: boolean;
  joiningId?: string;
  actionError?: string;
  onRetry: () => void;
  onAction: (item: AppNotificationView) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!signedIn) {
    return (
      <div className="app-notifications-empty-state">
        <Bell size={20} aria-hidden />
        <strong>{interfaceCopy('登录后查看通知')}</strong>
      </div>
    );
  }
  if (loading && items.length === 0) {
    return (
      <div className="app-notifications-empty-state">
        <Spin size="small" />
        <strong>{interfaceCopy('正在加载通知')}</strong>
      </div>
    );
  }
  if (error && items.length === 0) {
    return (
      <div className="app-notifications-empty-state">
        <Bell size={20} aria-hidden />
        <strong>{interfaceCopy('通知加载失败')}</strong>
        <Button size="small" onClick={onRetry}>
          {interfaceCopy('重试')}
        </Button>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div className="app-notifications-empty-state">
        <Bell size={20} aria-hidden />
        <strong>{interfaceCopy('暂无通知')}</strong>
      </div>
    );
  }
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
      {items.map((item) => (
        <article className="app-notifications-row" key={item.id}>
          <span className={`app-notifications-dot is-${item.level}`} aria-hidden="true" />
          <strong>{item.title}</strong>
          {item.body ? <span>{item.body}</span> : null}
          {item.actionLabel && item.actionRoute ? (
            <Button
              size="small"
              type="link"
              loading={joiningId === item.id}
              disabled={Boolean(joiningId && joiningId !== item.id)}
              onClick={() => onAction(item)}
            >
              {item.actionLabel}
            </Button>
          ) : (
            <small>{formatShortDateTime(item.createdAt)}</small>
          )}
          {actionError === item.id ? (
            <span className="app-notifications-action-error" role="alert">
              {interfaceCopy('操作失败，请重试')}
            </span>
          ) : null}
        </article>
      ))}
    </div>
  );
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
