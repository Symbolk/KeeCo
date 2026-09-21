import { Button, Spin } from 'antd';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AppNotificationView } from '@tlaic/shared/api';
import { collaborationsApi } from '@tlaic/shared/api';
import { useAppNotifications, useMarkAppNotificationRead } from '@tlaic/shared/hooks';
import { SettingsSectionPanel } from '@tlaic/shared/ui';
import { useSignedIn } from '../guestAccess';
import './NotificationsPage.css';

export default function NotificationsPage() {
  const signedIn = useSignedIn();
  const notifications = useAppNotifications({ limit: 20 }, { enabled: signedIn, retry: false });
  const markRead = useMarkAppNotificationRead();
  const navigate = useNavigate();
  const items = notifications.data?.data ?? [];
  const [joiningId, setJoiningId] = useState<string>();

  async function handleAction(item: AppNotificationView) {
    const collaborationId = collaborationIdFromRoute(item.actionRoute);
    setJoiningId(item.id);
    try {
      if (collaborationId) {
        try {
          await collaborationsApi.joinCollaborator({ collaborationId });
        } catch {
          // Already a member, or the invite is no longer valid.
        }
      }
      if (!item.readAt) {
        await markRead.mutateAsync(item.id);
      }
      navigate(item.actionRoute);
    } finally {
      setJoiningId(undefined);
    }
  }

  return (
    <main className="app-notifications-page" aria-label="通知中心">
      <header className="app-notifications-header">
        <div>
          <h1>通知中心</h1>
          <p>查看与你相关的最近站内通知。</p>
        </div>
        {signedIn ? <span>{`${items.length} 条最近通知`}</span> : null}
      </header>
      <SettingsSectionPanel title="最近通知">
        <NotificationList
          signedIn={signedIn}
          items={items}
          loading={notifications.isLoading || notifications.isFetching}
          error={Boolean(notifications.error)}
          joiningId={joiningId}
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
  onRetry,
  onAction
}: {
  signedIn: boolean;
  items: AppNotificationView[];
  loading: boolean;
  error: boolean;
  joiningId?: string;
  onRetry: () => void;
  onAction: (item: AppNotificationView) => void;
}) {
  if (!signedIn) {
    return (
      <div className="app-notifications-empty-state">
        <Bell size={20} aria-hidden />
        <strong>登录后查看通知</strong>
        <span>登录后可查看与你相关的消息与提醒。</span>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="app-notifications-empty-state">
        <Spin size="small" />
        <strong>正在加载通知</strong>
        <span>正在读取你的站内通知。</span>
      </div>
    );
  }
  if (error) {
    return (
      <div className="app-notifications-empty-state">
        <Bell size={20} aria-hidden />
        <strong>通知加载失败</strong>
        <span>当前通知暂时不可用。</span>
        <Button size="small" onClick={onRetry}>
          重试
        </Button>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div className="app-notifications-empty-state">
        <Bell size={20} aria-hidden />
        <strong>暂无通知</strong>
        <span>暂无新的站内通知。</span>
      </div>
    );
  }
  return (
    <div className="app-notifications-list">
      {items.map((item) => (
        <article className="app-notifications-row" key={item.id}>
          <span className={`app-notifications-dot is-${item.level}`} aria-hidden="true" />
          <strong>{item.title}</strong>
          <span>{item.body || '无详细内容'}</span>
          {item.actionLabel && item.actionRoute ? (
            <Button
              size="small"
              type="link"
              loading={joiningId === item.id}
              onClick={() => onAction(item)}
            >
              {item.actionLabel}
            </Button>
          ) : (
            <small>{formatShortDateTime(item.createdAt)}</small>
          )}
        </article>
      ))}
    </div>
  );
}

export function collaborationIdFromRoute(route: string | undefined): string | undefined {
  const value = route?.trim();
  if (!value) return undefined;
  try {
    return new URL(value, 'https://local.invalid').searchParams.get('cid')?.trim() || undefined;
  } catch {
    return undefined;
  }
}

function formatShortDateTime(value: string | undefined): string {
  if (!value) return '暂无记录';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '暂无记录';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}
