import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, Modal } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api/client';

import './connection.css';

const path = '/api/v1/connectors/feishu';
interface Status {
  configured: boolean;
  application?: { clientId: string; managed: boolean };
  redirectUri: string;
  phase: string;
  connections: { id: string; label: string; status: string }[];
}
export function FeishuConnectionDialog({
  open,
  onClose,
  onConnected,
  onSelectCalendar,
  returnAfterAuthorization = false,
  assertActive
}: {
  open: boolean;
  onClose: () => void;
  onConnected: () => Promise<void>;
  onSelectCalendar: (connectionId: string, calendarId: string) => Promise<void>;
  returnAfterAuthorization?: boolean;
  assertActive: () => void;
}) {
  const label = '飞书';
  const [status, setStatus] = useState<Status>();
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [editingApp, setEditingApp] = useState(false);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [calendars, setCalendars] = useState<{ id: string; title: string }[]>([]);
  const live = useRef(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const authorizationRequested = useRef(false);
  const load = useCallback(async () => {
    assertActive();
    const expected = generation.current;
    const next = await apiGet<Status>(path);
    if (live.current && generation.current === expected) {
      setStatus(next);
      if (next.phase === 'complete' || next.phase === 'failed') setUrl('');
      if (next.phase === 'complete' && authorizationRequested.current && returnAfterAuthorization) {
        authorizationRequested.current = false;
        onClose();
      }
    }
  }, [assertActive, returnAfterAuthorization, onClose]);
  useEffect(() => {
    live.current = open;
    generation.current += 1;
    if (!open) {
      authorizationRequested.current = false;
      setUrl('');
      setSelected(undefined);
      setCalendars([]);
      setClientSecret('');
      setEditingApp(false);
      return;
    }
    setBusy(pending.current);
    setError('');
    let loading = false;
    const poll = async (initial = false) => {
      if (loading || pending.current || (!initial && document.visibilityState === 'hidden')) return;
      loading = true;
      try {
        await load();
      } catch {
        if (live.current) setError(`无法读取${label}连接，请重试`);
      } finally {
        loading = false;
      }
    };
    void poll(true);
    const visible = () => void poll();
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      live.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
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
      action: 'authorize',
      ...(connectionId ? { connectionId } : {})
    });
    const parsed = new URL(result.authorizeUrl);
    if (
      parsed.origin + parsed.pathname !==
        'https://accounts.feishu.cn/open-apis/authen/v1/authorize' ||
      parsed.username ||
      parsed.password ||
      parsed.hash
    )
      throw new Error('授权地址无效');
    if (live.current) {
      authorizationRequested.current = true;
      setUrl(parsed.toString());
    }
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
          {!status.configured || editingApp ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  await apiCommand(path, {
                    action: 'configure',
                    clientId: clientId.trim(),
                    clientSecret
                  });
                  setClientSecret('');
                  setEditingApp(false);
                });
              }}
            >
              <label>
                App ID
                <Input
                  aria-label="App ID"
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <label>
                App Secret
                <Input.Password
                  aria-label="App Secret"
                  value={clientSecret}
                  onChange={(event) => setClientSecret(event.target.value)}
                  autoComplete="off"
                  visibilityToggle={false}
                />
              </label>
              <p>
                回调地址：<code>{status.redirectUri}</code>
              </p>
              {status.configured && <p>保存后请重新授权已有连接。</p>}
              <Button
                type="text"
                htmlType="submit"
                disabled={busy || !clientId.trim() || !clientSecret}
              >
                保存应用配置
              </Button>
              {editingApp && (
                <Button
                  type="text"
                  disabled={busy}
                  onClick={() => {
                    setEditingApp(false);
                    setClientSecret('');
                  }}
                >
                  取消
                </Button>
              )}
            </form>
          ) : (
            <>
              {!status.application?.managed && (
                <Button
                  type="text"
                  disabled={busy}
                  onClick={() => {
                    setClientId(status.application?.clientId ?? '');
                    setClientSecret('');
                    setEditingApp(true);
                  }}
                >
                  应用配置
                </Button>
              )}
              {url ? (
                <p>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    前往{label}授权
                  </a>
                </p>
              ) : (
                <Button type="text" disabled={busy} onClick={() => void run(() => authorize())}>
                  连接{label}
                </Button>
              )}
              {['pending', 'exchanging', 'exchanged'].includes(status.phase) && (
                <div className="feishu-connection-actions">
                  <span role="status">等待授权</span>
                  <Button
                    type="text"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await apiCommand(path, { action: 'cancel' });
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
                <div key={connection.id} className="feishu-connection-row">
                  <span>
                    {connection.label}
                    {connection.status !== 'active' ? ' · 授权已失效' : ''}
                  </span>
                  <div className="feishu-connection-actions">
                    {connection.status === 'active' && (
                      <Button
                        type="text"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const result = await apiGet<{
                              calendars: { id: string; title: string }[];
                            }>(`${path}/calendars`, {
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
                      type="text"
                      disabled={busy}
                      onClick={() => void run(() => authorize(connection.id))}
                    >
                      重新授权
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
                  <p>同步最近一天及未来 30 天的日程。</p>
                  {calendars.length ? (
                    calendars.map((calendar) => (
                      <div className="feishu-connection-row" key={calendar.id}>
                        <span>{calendar.title}</span>
                        <Button
                          type="text"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await onSelectCalendar(selected, calendar.id);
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
            </>
          )}
        </>
      )}
      {busy && <p role="status">正在处理…</p>}
    </Modal>
  );
}
