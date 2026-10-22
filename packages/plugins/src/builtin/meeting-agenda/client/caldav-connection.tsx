import { useEffect, useRef, useState } from 'react';
import { Button, Input, Modal } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api/client';

const path = '/api/v1/meeting-agenda';
type Connection = { id: string; label: string; status: string };
export function CaldavConnectionDialog({
  provider,
  open,
  onClose,
  onConnected,
  assertActive
}: {
  provider: 'wecom' | 'tencent-meeting';
  open: boolean;
  onClose: () => void;
  onConnected: () => Promise<void>;
  assertActive: () => void;
}) {
  const label = provider === 'wecom' ? '企业微信' : '腾讯会议';
  const [connections, setConnections] = useState<Connection[]>();
  const [form, setForm] = useState(false);
  const [renew, setRenew] = useState<string>();
  const [username, setUsername] = useState(''),
    [password, setPassword] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [calendars, setCalendars] = useState<{ id: string; title: string }[]>([]);
  const generation = useRef(0),
    pending = useRef(false);
  useEffect(() => {
    const current = ++generation.current;
    setPassword('');
    setError('');
    setSelected(undefined);
    setCalendars([]);
    setConnections(undefined);
    setForm(false);
    setRenew(undefined);
    setUsername('');
    if (open) {
      void (async () => {
        try {
          assertActive();
          const result = await apiGet<{ connections: Connection[] }>(`${path}/${provider}`);
          if (generation.current === current) setConnections(result.connections);
        } catch {
          if (generation.current === current) setError('无法读取日历连接，请重试');
        }
      })();
    }
    return () => {
      generation.current++;
    };
  }, [open, provider, assertActive]);
  async function run(action: (valid: () => boolean) => Promise<void>) {
    if (pending.current) return;
    const current = generation.current;
    const valid = () => generation.current === current;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      assertActive();
      await action(valid);
      if (valid()) {
        const result = await apiGet<{ connections: Connection[] }>(`${path}/${provider}`);
        if (valid()) setConnections(result.connections);
      }
    } catch (cause) {
      if (valid()) setError(cause instanceof Error ? cause.message : '操作失败，请重试');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function select(id: string, valid: () => boolean) {
    const result = await apiGet<{ calendars: { id: string; title: string }[] }>(
      `${path}/${provider}/calendars`,
      { query: { connectionId: id } }
    );
    if (valid()) {
      setSelected(id);
      setCalendars(result.calendars);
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
      {!connections ? (
        <p role="status">正在读取…</p>
      ) : (
        <>
          {form || !connections.length ? (
            <form
              className="meeting-agenda-form"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async (valid) => {
                  let result;
                  try {
                    result = await apiCommand<{ connectionId: string }>(path, {
                      action: 'connect-caldav',
                      provider,
                      username: username.trim(),
                      password,
                      ...(renew ? { connectionId: renew } : {})
                    });
                  } finally {
                    setPassword('');
                  }
                  if (valid()) {
                    setForm(false);
                    setRenew(undefined);
                    await select(result.connectionId, valid);
                  }
                });
              }}
            >
              <label>
                同步账号
                <Input
                  aria-label={`${label}同步账号`}
                  value={username}
                  readOnly={!!renew}
                  onChange={(event) => setUsername(event.target.value)}
                  required
                  maxLength={512}
                />
              </label>
              <label>
                同步密码
                <Input
                  aria-label={`${label}同步密码`}
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  maxLength={1024}
                />
              </label>
              <p>
                {provider === 'wecom'
                  ? '从企业微信「日程设置 → 同步至其他日历」获取。'
                  : '从腾讯会议「设置 → 同步日历」获取。'}
                仅用于读取日历。
              </p>
              <div className="meeting-agenda-actions">
                <Button htmlType="submit" loading={busy}>
                  {renew ? '保存' : '连接'}
                </Button>
                {!!connections.length && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setForm(false);
                      setPassword('');
                    }}
                  >
                    取消
                  </Button>
                )}
              </div>
            </form>
          ) : (
            <>
              <Button
                disabled={busy}
                onClick={() => {
                  setUsername('');
                  setRenew(undefined);
                  setForm(true);
                }}
              >
                连接{label}
              </Button>
              {connections.map((connection) => (
                <div key={connection.id} className="meeting-agenda-source-row">
                  <span>
                    {connection.label}
                    {connection.status === 'active' ? '' : ' · 授权已失效'}
                  </span>
                  <div className="meeting-agenda-actions">
                    {connection.status === 'active' && (
                      <Button
                        disabled={busy}
                        onClick={() => void run((valid) => select(connection.id, valid))}
                      >
                        选择日历
                      </Button>
                    )}
                    <Button
                      disabled={busy}
                      onClick={() => {
                        setUsername(connection.label);
                        setRenew(connection.id);
                        setForm(true);
                        setPassword('');
                      }}
                    >
                      更新密码
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void run(async (valid) => {
                          await apiCommand(path, {
                            action: 'disconnect-caldav',
                            provider,
                            connectionId: connection.id
                          });
                          if (valid()) {
                            setSelected(undefined);
                            setCalendars([]);
                            await onConnected();
                          }
                        })
                      }
                    >
                      断开
                    </Button>
                  </div>
                </div>
              ))}
              {selected && (
                <section aria-label="选择日历">
                  <p>最近一天及未来 30 天</p>
                  {!calendars.length && <p>暂无可读取的日历</p>}
                  {calendars.map((calendar) => (
                    <div key={calendar.id} className="meeting-agenda-source-row">
                      <span>{calendar.title}</span>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void run(async (valid) => {
                            await apiCommand(path, {
                              action: 'connect-caldav-calendar',
                              provider,
                              connectionId: selected,
                              calendarId: calendar.id
                            });
                            if (valid()) {
                              await onConnected();
                              onClose();
                            }
                          })
                        }
                      >
                        同步
                      </Button>
                    </div>
                  ))}
                </section>
              )}
            </>
          )}
        </>
      )}
    </Modal>
  );
}
