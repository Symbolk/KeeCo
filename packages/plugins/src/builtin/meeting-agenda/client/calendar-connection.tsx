import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, Modal } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api/client';

const path = '/api/v1/meeting-agenda';
interface Status {
  configured: boolean;
  redirectUri: string;
  phase: string;
  connections: { id: string; label: string; status: string }[];
}
export function CalendarConnectionDialog({
  provider = 'feishu',
  open,
  onClose,
  onConnected,
  assertActive
}: {
  provider?: 'feishu' | 'google' | 'outlook' | 'dingtalk';
  open: boolean;
  onClose: () => void;
  onConnected: () => Promise<void>;
  assertActive: () => void;
}) {
  const label =
    provider === 'feishu'
      ? '飞书'
      : provider === 'google'
        ? 'Google'
        : provider === 'outlook'
          ? 'Outlook'
          : '钉钉';
  const idLabel = provider === 'feishu' ? 'App ID' : 'Client ID';
  const secretLabel = provider === 'feishu' ? 'App Secret' : 'Client Secret';
  const [status, setStatus] = useState<Status>();
  const [configure, setConfigure] = useState(false);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [calendars, setCalendars] = useState<{ id: string; title: string }[]>([]);
  const live = useRef(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    assertActive();
    const expected = generation.current;
    const next = await apiGet<Status>(`${path}/${provider}`);
    if (live.current && generation.current === expected) {
      setStatus(next);
      if (next.phase === 'complete' || next.phase === 'failed') setUrl('');
    }
  }, [assertActive, provider]);
  useEffect(() => {
    live.current = open;
    generation.current += 1;
    if (!open) {
      setSecret('');
      setUrl('');
      setSelected(undefined);
      setCalendars([]);
      return;
    }
    setBusy(pending.current);
    setError('');
    let loading = false;
    const poll = async () => {
      if (loading || pending.current || document.visibilityState === 'hidden') return;
      loading = true;
      try {
        await load();
      } catch {
        if (live.current) setError(`无法读取${label}连接，请重试`);
      } finally {
        loading = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      live.current = false;
      window.clearInterval(timer);
    };
  }, [open, load]);
  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    generation.current += 1;
    setBusy(true);
    setError('');
    try {
      assertActive();
      await action();
      if (live.current) await load();
    } catch (cause) {
      if (live.current) setError(cause instanceof Error ? cause.message : '操作失败，请重试');
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function authorize(connectionId?: string) {
    const result = await apiCommand<{ authorizeUrl: string }>(path, {
      action: `authorize-${provider}`,
      ...(connectionId ? { connectionId } : {})
    });
    const parsed = new URL(result.authorizeUrl);
    if (
      parsed.origin + parsed.pathname !==
      (provider === 'feishu'
        ? 'https://open.feishu.cn/open-apis/authen/v1/authorize'
        : provider === 'google'
          ? 'https://accounts.google.com/o/oauth2/v2/auth'
          : provider === 'outlook'
            ? 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
            : 'https://login.dingtalk.com/oauth2/auth')
    )
      throw new Error('授权地址无效');
    if (live.current) setUrl(parsed.toString());
  }
  return (
    <Modal
      title={`${label}日历`}
      open={open}
      overlaySize="compact"
      onCancel={onClose}
      footer={null}
    >
      {error && <p role="alert">{error}</p>}
      {!status ? (
        <p role="status">正在读取…</p>
      ) : (
        <>
          {!status.configured || configure ? (
            <form
              className="meeting-agenda-form"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  try {
                    await apiCommand(path, {
                      action: `configure-${provider}`,
                      clientId: clientId.trim(),
                      clientSecret: secret
                    });
                  } finally {
                    setSecret('');
                  }
                  if (live.current) {
                    setConfigure(false);
                    setUrl('');
                  }
                });
              }}
            >
              <label>
                {idLabel}
                <Input
                  aria-label={`${label} ${idLabel}`}
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                  required
                  maxLength={240}
                />
              </label>
              <label>
                {secretLabel}
                <Input
                  aria-label={`${label} ${secretLabel}`}
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  required
                  maxLength={512}
                />
              </label>
              <label>
                回调地址
                <Input aria-label={`${label}回调地址`} value={status.redirectUri} readOnly />
              </label>
              <p>
                {provider === 'feishu'
                  ? '在飞书应用中登记回调地址，并开通日历只读和离线访问权限。'
                  : provider === 'google'
                    ? '使用 Google Web 应用凭据，登记此回调地址并启用 Calendar API。'
                    : provider === 'outlook'
                      ? '使用支持个人与组织账号的 Entra Web 应用，登记回调地址并开通日历只读权限。'
                      : '登记此回调地址，开通个人日历与日程读取权限。'}
              </p>
              <Button htmlType="submit" loading={busy}>
                保存
              </Button>
            </form>
          ) : (
            <>
              {url ? (
                <p>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    前往{label}授权
                  </a>
                </p>
              ) : (
                <Button disabled={busy} onClick={() => void run(() => authorize())}>
                  连接{label}
                </Button>
              )}
              {['pending', 'exchanging', 'exchanged'].includes(status.phase) && (
                <div className="meeting-agenda-actions">
                  <span role="status">等待授权</span>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await apiCommand(path, { action: `cancel-${provider}` });
                        if (live.current) setUrl('');
                      })
                    }
                  >
                    取消授权
                  </Button>
                </div>
              )}
              {status.phase === 'failed' && <p role="status">授权未完成，请重新连接</p>}
              {status.connections.map((connection) => (
                <div key={connection.id} className="meeting-agenda-source-row">
                  <span>
                    {connection.label}
                    {connection.status !== 'active' ? ' · 授权已失效' : ''}
                  </span>
                  <div className="meeting-agenda-actions">
                    {connection.status === 'active' && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const result = await apiGet<{
                              calendars: { id: string; title: string }[];
                            }>(`${path}/${provider}/calendars`, {
                              query: { connectionId: connection.id }
                            });
                            if (live.current) {
                              setSelected(connection.id);
                              setCalendars(result.calendars);
                            }
                          })
                        }
                      >
                        选择日历
                      </Button>
                    )}
                    <Button
                      disabled={busy}
                      onClick={() => void run(() => authorize(connection.id))}
                    >
                      重新授权
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await apiCommand(path, {
                            action: `disconnect-${provider}`,
                            connectionId: connection.id
                          });
                          if (live.current) {
                            setSelected(undefined);
                            setCalendars([]);
                          }
                          await onConnected();
                        })
                      }
                    >
                      断开
                    </Button>
                  </div>
                </div>
              ))}
              {selected && (
                <section aria-label={`${label}日历列表`}>
                  <p>
                    同步最近一天及未来 30 天的日程。
                  </p>
                  {calendars.length ? (
                    calendars.map((calendar) => (
                      <div className="meeting-agenda-source-row" key={calendar.id}>
                        <span>{calendar.title}</span>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await apiCommand(path, {
                                action: `connect-${provider}-calendar`,
                                connectionId: selected,
                                calendarId: calendar.id
                              });
                              await onConnected();
                              if (live.current) onClose();
                            })
                          }
                        >
                          同步
                        </Button>
                      </div>
                    ))
                  ) : (
                    <p>没有可读取的日历</p>
                  )}
                </section>
              )}
              <Button disabled={busy} onClick={() => setConfigure(true)}>
                应用配置
              </Button>
            </>
          )}
        </>
      )}
    </Modal>
  );
}
