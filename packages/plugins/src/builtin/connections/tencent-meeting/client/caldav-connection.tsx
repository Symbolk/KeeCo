import { useEffect, useRef, useState } from 'react';
import { Button, Input, Modal } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import './connection.css';

const path = '/api/v1/connectors/tencent-meeting';
type Connection = { id: string; label: string; status: string };
export function CaldavConnectionDialog({
  open,
  onClose,
  onConnected,
  assertActive,
  onSelectCalendar
}: {
  open: boolean;
  onClose: () => void;
  onConnected: () => Promise<void>;
  assertActive: () => void;
  onSelectCalendar: (connectionId: string, calendarId: string) => Promise<void>;
}) {
  const label = '腾讯会议';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [connections, setConnections] = useState<Connection[]>();
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [calendars, setCalendars] = useState<{ id: string; title: string }[]>([]);
  const generation = useRef(0),
    pending = useRef(false);
  useEffect(() => {
    const current = ++generation.current;
    setError('');
    setSelected(undefined);
    setCalendars([]);
    setConnections(undefined);
    if (open) {
      void (async () => {
        try {
          assertActive();
          const result = await apiGet<{ connections: Connection[] }>(`${path}/calendar`);
          if (generation.current === current) setConnections(result.connections);
        } catch {
          if (generation.current === current) setError('无法读取日历连接，请重试');
        }
      })();
    }
    return () => {
      generation.current++;
    };
  }, [open, assertActive]);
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
        const result = await apiGet<{ connections: Connection[] }>(`${path}/calendar`);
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
      `${path}/calendar/calendars`,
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
      onCancel={() => {
        if (!busy) onClose();
      }}
      closable={!busy}
      mask={{ closable: !busy }}
      footer={null}
    >
      {error && <p role="alert">{error}</p>}
      {!connections && !error ? (
        <p role="status">正在读取…</p>
      ) : (
        <>
          <form
            className="tencent-connection-form"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async (valid) => {
                const result = await apiCommand<{ connectionId: string }>(path, {
                  action: 'connect-calendar',
                  username,
                  password
                });
                if (valid()) {
                  setPassword('');
                  await select(result.connectionId, valid);
                }
              });
            }}
          >
            <label>
              同步账号
              <Input
                aria-label="同步账号"
                value={username}
                autoComplete="off"
                required
                disabled={busy}
                onChange={(event) => setUsername(event.target.value)}
              />
            </label>
            <label>
              日历同步密码
              <Input.Password
                aria-label="日历同步密码"
                value={password}
                autoComplete="new-password"
                required
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <p>
              使用腾讯会议「设置 → 同步日历 →
              通过账号同步至其他日历」中的专用账号和密码，仅同步会议日程。
            </p>
            <Button type="text" htmlType="submit" loading={busy}>
              连接并读取日历
            </Button>
          </form>
          {!!connections?.length && (
            <>
              {connections.map((connection) => (
                <div key={connection.id} className="tencent-connection-row">
                  <span>
                    {connection.label}
                    {connection.status === 'active' ? '' : ' · 授权已失效'}
                  </span>
                  <div className="tencent-connection-actions">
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
                      onClick={() =>
                        void run(async (valid) => {
                          await apiCommand(path, {
                            action: 'disconnect-calendar',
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
                    <div key={calendar.id} className="tencent-connection-row">
                      <span>{calendar.title}</span>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void run(async (valid) => {
                            await onSelectCalendar(selected, calendar.id);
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
