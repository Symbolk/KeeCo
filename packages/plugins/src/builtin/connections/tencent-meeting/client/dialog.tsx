import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { CaldavConnectionDialog } from './caldav-connection';

// Reserve a browser tab during the click, before the CLI asynchronously returns its URL.
// Desktop hosts deny blank tabs but handle the subsequent HTTPS open in the system browser.
function reserveAuthorizationWindow() {
  let popup: Window | null = null;
  try {
    popup = window.open('about:blank', '_blank');
    if (popup) popup.opener = null;
  } catch {
    /* fallback link remains */
  }
  return {
    navigate(url: string) {
      if (popup && !popup.closed) {
        popup.location.replace(url);
        popup = null;
      } else window.open(url, '_blank', 'noopener,noreferrer');
    },
    cancel() {
      if (popup && !popup.closed) popup.close();
      popup = null;
    }
  };
}
const path = '/api/v1/connectors/tencent-meeting';
type Status = {
  available: boolean;
  phase: 'idle' | 'pending' | 'connected' | 'failed' | 'cancelled';
  authorizeUrl?: string;
  error?: string;
  connections: { id: string; label: string; status: string }[];
};
function safeUrl(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.origin === 'https://meeting.tencent.com' &&
      url.pathname === '/marketplace/tencentmeeting-cli-auth.html' &&
      !url.username &&
      !url.password &&
      !url.hash
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
export function TencentConnectionDialog({
  onClose,
  onConnected,
  assertActive,
  onSync,
  onSelectCalendar
}: {
  onClose: () => void;
  onConnected: () => Promise<void>;
  assertActive: () => void;
  onSync: (connectionId: string) => Promise<void>;
  onSelectCalendar: (connectionId: string, calendarId: string) => Promise<void>;
}) {
  const label = '腾讯会议';
  const [status, setStatus] = useState<Status>();
  const [fallback, setFallback] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const authorizationWindow = useRef<ReturnType<typeof reserveAuthorizationWindow> | null>(null);
  const mounted = useRef(true),
    pending = useRef(false),
    autoSync = useRef(false);
  const load = useCallback(async () => {
    assertActive();
    const next = await apiGet<Status>(path);
    if (mounted.current) {
      setStatus(next);
      const authorizeUrl = safeUrl(next.authorizeUrl);
      if (next.phase === 'pending' && authorizeUrl && authorizationWindow.current) {
        authorizationWindow.current.navigate(authorizeUrl);
        authorizationWindow.current = null;
      } else if (next.phase !== 'pending') {
        authorizationWindow.current?.cancel();
        authorizationWindow.current = null;
      }
    }
    return next;
  }, [assertActive]);
  useEffect(() => {
    mounted.current = true;
    let running = false;
    const refresh = async () => {
      if (running || pending.current || fallback) return;
      running = true;
      try {
        await load();
      } catch (cause) {
        if (mounted.current)
          setError(cause instanceof Error ? cause.message : '无法读取连接，请重试。');
      } finally {
        running = false;
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => {
      mounted.current = false;
      authorizationWindow.current?.cancel();
      authorizationWindow.current = null;
      window.clearInterval(timer);
    };
  }, [load, fallback]);
  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      assertActive();
      await action();
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : '连接失败，请重试。');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function sync(connectionId: string) {
    await onSync(connectionId);
    await onConnected();
    if (mounted.current) onClose();
  }
  useEffect(() => {
    const connection = status?.connections[0];
    if (!connection || connection.status !== 'active' || !autoSync.current || pending.current)
      return;
    autoSync.current = false;
    void run(() => sync(connection.id));
  });
  if (fallback)
    return (
      <CaldavConnectionDialog
        open
        onSelectCalendar={onSelectCalendar}
        onClose={() => setFallback(false)}
        onConnected={onConnected}
        assertActive={assertActive}
      />
    );
  const url = safeUrl(status?.authorizeUrl);
  const close = () =>
    void run(async () => {
      if (status?.phase === 'pending') await apiCommand(path, { action: 'cancel' });
      onClose();
    });
  return (
    <Modal
      title={label}
      open
      overlaySize="compact"
      footer={null}
      onCancel={close}
      closable={!busy}
      mask={{ closable: !busy }}
    >
      {error && <p role="alert">{error}</p>}
      {!status && !error && <p role="status">正在读取连接…</p>}
      {busy && <p role="status">正在处理…</p>}
      {status?.phase === 'pending' ? (
        <>
          <p role="status">{url ? `等待${label}授权，请在授权页完成确认。` : '正在准备授权…'}</p>
          {url && (
            <a href={url} target="_blank" rel="noreferrer">
              打开{label}授权
            </a>
          )}
          <Button
            type="text"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                autoSync.current = false;
                await apiCommand(path, { action: 'cancel' });
                await load();
              })
            }
          >
            取消授权
          </Button>
        </>
      ) : status?.connections.length ? (
        status.connections.map((connection) => (
          <div key={connection.id}>
            <p>
              {connection.label} · {connection.status === 'active' ? '已授权' : '授权已失效'}
            </p>
            <Button
              type="text"
              disabled={busy || connection.status !== 'active'}
              onClick={() => void run(() => sync(connection.id))}
            >
              同步会议
            </Button>
            <Button
              type="text"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await apiCommand(path, {
                    action: 'disconnect',
                    connectionId: connection.id
                  });
                  await load();
                  await onConnected();
                })
              }
            >
              断开连接
            </Button>
            <p>断开后停止 KeeCo 同步；平台授权需在{label}中撤销。</p>
          </div>
        ))
      ) : (
        <>
          {status?.phase === 'failed' && (
            <p role="alert">{status.error || '授权未完成或已超时，请重试。'}</p>
          )}
          {status && !status.available && <p>当前设备暂不支持直接授权。</p>}
          <p>
            {
              '腾讯授权包含用户信息、会议及录制管理权限。KeeCo 仅查询会议并保存日程；官方查询可能附带录制和纪要，KeeCo 不保留这些内容。'
            }
          </p>
          <Button
            type="text"
            disabled={busy || !status?.available}
            onClick={() =>
              void run(async () => {
                autoSync.current = true;
                authorizationWindow.current = reserveAuthorizationWindow();
                try {
                  await apiCommand(path, { action: 'authorize' });
                  await load();
                } catch (cause) {
                  authorizationWindow.current?.cancel();
                  authorizationWindow.current = null;
                  throw cause;
                }
              })
            }
          >
            授权{label}
          </Button>
        </>
      )}
      {error && (
        <Button
          type="text"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await load();
            })
          }
        >
          重试
        </Button>
      )}
      <Button
        type="text"
        disabled={busy || status?.phase === 'pending'}
        onClick={() => setFallback(true)}
      >
        使用日历同步
      </Button>
    </Modal>
  );
}
