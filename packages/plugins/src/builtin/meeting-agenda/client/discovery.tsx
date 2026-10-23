import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { apiCommand } from '@keeco/shared/api/client';
import {
  agendaProviderLabels,
  type AgendaBatchConnection,
  type AgendaCalendarReference,
  type AgendaDiscovery,
  type AgendaProvider
} from '@keeco/contracts';

const path = '/api/v1/meeting-agenda';
const key = (value: AgendaCalendarReference) =>
  JSON.stringify([
    value.provider,
    'connectionId' in value ? value.connectionId : null,
    value.calendarId
  ]);
export function CalendarDiscoveryDialog({
  onClose,
  onConnected,
  onConnectProvider,
  assertActive
}: {
  onClose: () => void;
  onConnected: () => Promise<void>;
  onConnectProvider: (provider: Exclude<AgendaProvider, 'system-calendar'>) => void;
  assertActive: () => void;
}) {
  const [discovery, setDiscovery] = useState<AgendaDiscovery>();
  const [selected, setSelected] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  const pending = useRef(false);
  async function discover() {
    assertActive();
    const result = await apiCommand<AgendaDiscovery>(path, { action: 'discover-calendars' });
    if (!alive.current) return;
    setDiscovery(result);
    // An enabled source needs no repeated setup; disabled sources stay opt-in.
    setSelected(
      new Set(
        result.calendars
          .filter((item) => !item.sourceId)
          .slice(0, 32)
          .map((item) => key(item.reference))
      )
    );
  }
  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      assertActive();
      await action();
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : '发现失败，请重试');
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void run(discover);
    return () => {
      alive.current = false;
    };
  }, []);
  const available = discovery?.calendars.filter((item) => !item.enabled) ?? [];
  return (
    <Modal title="连接日历" open overlaySize="standard" onCancel={onClose} footer={null}>
      <div className="meeting-agenda-form">
        <p>发现系统日历和已授权账号，连接后自动同步。</p>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {!discovery && <p role="status">{busy ? '正在发现…' : '未读取日历'}</p>}
        {discovery?.providers.map(({ provider, state }) => {
          const calendars = discovery.calendars.filter(
            (item) => item.reference.provider === provider
          );
          return (
            <section key={provider} aria-label={agendaProviderLabels[provider]}>
              <div className="meeting-agenda-actions">
                <strong>{agendaProviderLabels[provider]}</strong>
                {state === 'unavailable' && <span>当前宿主不可用</span>}
                {state === 'failed' && <span role="status">部分日历读取失败</span>}
                {state === 'configure' && <span>暂不可用</span>}
                {(provider === 'wecom' || provider === 'tencent-meeting') &&
                  state === 'authorize' && <span>网页授权暂不可用</span>}
                {state === 'ready' && !calendars.length && <span>暂无日历</span>}
                {provider === 'system-calendar'
                  ? state === 'authorize' && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await apiCommand(path, { action: 'authorize-calendar' });
                            await discover();
                          })
                        }
                      >
                        授权系统日历
                      </Button>
                    )
                  : state !== 'unavailable' &&
                    state !== 'configure' &&
                    ((provider !== 'wecom' && provider !== 'tencent-meeting') ||
                      state !== 'authorize') && (
                      <Button disabled={busy} onClick={() => onConnectProvider(provider)}>
                        {calendars.length ? '管理账号' : '连接账号'}
                      </Button>
                    )}
              </div>
              {calendars.map((item) => (
                <label className="meeting-agenda-discovery-item" key={key(item.reference)}>
                  <input
                    type="checkbox"
                    checked={item.enabled || selected.has(key(item.reference))}
                    disabled={busy || item.enabled}
                    onChange={(event) =>
                      setSelected((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(key(item.reference));
                        else next.delete(key(item.reference));
                        return next;
                      })
                    }
                  />
                  <span>
                    {item.title}
                    <small className="meeting-agenda-meta">
                      {item.accountLabel}
                      {item.enabled ? ' · 已添加' : item.sourceId ? ' · 已停用' : ''}
                    </small>
                  </span>
                </label>
              ))}
            </section>
          );
        })}
        <div className="meeting-agenda-actions">
          <Button disabled={busy} onClick={() => void run(discover)}>
            重新发现
          </Button>
          {!!available.length && (
            <Button
              disabled={busy}
              onClick={() =>
                setSelected(new Set(available.slice(0, 32).map((item) => key(item.reference))))
              }
            >
              全选（最多 32 本）
            </Button>
          )}
          <Button
            disabled={busy || !selected.size || selected.size > 32}
            onClick={() =>
              void run(async () => {
                const calendars = available
                  .filter((item) => selected.has(key(item.reference)))
                  .map((item) => item.reference);
                const result = await apiCommand<AgendaBatchConnection>(path, {
                  action: 'connect-calendars',
                  calendars
                });
                await onConnected();
                if (!alive.current) return;
                const added = result.results.filter((item) => item.sourceId);
                const failed = result.results.filter((item) => item.error);
                const completed = new Map(
                  added.map((item) => [key(item.reference), item.sourceId!])
                );
                setDiscovery(
                  (current) =>
                    current && {
                      ...current,
                      calendars: current.calendars.map((item) =>
                        completed.has(key(item.reference))
                          ? {
                              ...item,
                              enabled: true,
                              sourceId: completed.get(key(item.reference))!
                            }
                          : item
                      )
                    }
                );
                setSelected(new Set(failed.map((item) => key(item.reference))));
                setNotice(added.length ? `已添加 ${added.length} 本日历，自动同步中` : '');
                if (failed.length) setError(`${failed.length} 本连接失败，请重新发现或授权`);
              })
            }
          >
            {busy ? '处理中…' : `连接所选${selected.size ? `（${selected.size}）` : ''}`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
