import { time, agendaTimeLabel } from './time';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  agendaProviderLabels,
  agendaProviders,
  type AgendaEvent,
  type AgendaProvider,
  type AgendaSnapshot,
  type AgendaSource,
  type SystemCalendarReply
} from '@keeco/contracts';
import type { AgendaCapabilities } from '@keeco/contracts';
import { Button, Input, Modal, Select, Tabs } from '@keeco/components/basic';
import { createClientIdempotencyKey } from '@keeco/shared/api';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { CalendarConnectionDialog } from './calendar-connection';
import { CaldavConnectionDialog } from './caldav-connection';
import { CalendarDiscoveryDialog } from './discovery';
import { groupAgendaOccurrences } from '../occurrences';

const path = '/api/v1/meeting-agenda';
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : '日程操作失败，请重试。';
const connectionLabel = (source: AgendaSource) =>
  ({
    manual: '手动整理',
    connected: '已连接',
    disconnected: '连接已断开',
    error: '同步失败'
  })[source.connection];
export default function AgendaPage({
  assertActive,
  onOpenSession,
  embedded = false,
  focusEventId
}: {
  embedded?: boolean;
  focusEventId?: string;
  assertActive: () => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const [snapshot, setSnapshot] = useState<AgendaSnapshot>();
  const occurrences = useMemo(
    () => (snapshot ? groupAgendaOccurrences(snapshot.events, snapshot.sources) : []),
    [snapshot]
  );
  const [capabilities, setCapabilities] = useState<AgendaCapabilities>();
  const [due, setDue] = useState<AgendaEvent[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sourceForm, setSourceForm] = useState(false);
  const [discoveryForm, setDiscoveryForm] = useState(false);
  const returnToDiscovery = useRef(false);
  const [calendarForm, setCalendarForm] = useState(false);
  const [connectionForm, setConnectionForm] = useState<
    'feishu' | 'google' | 'outlook' | 'dingtalk' | 'wecom' | 'tencent-meeting'
  >();
  const [calendars, setCalendars] = useState<SystemCalendarReply>();
  const [importForm, setImportForm] = useState(false);
  const [provider, setProvider] = useState<AgendaProvider>('feishu');
  const [label, setLabel] = useState('');
  const [sourceId, setSourceId] = useState('');
  const commandKey = useRef(createClientIdempotencyKey('agenda-invitation'));
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [joiningEventId, setJoiningEventId] = useState<string>();
  const joining = occurrences.find((group) =>
    group.members.some((event) => event.id === joiningEventId)
  )?.event;
  const focused = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focusEventId || !snapshot || focused.current === focusEventId) return;
    focused.current = focusEventId;
    const event = occurrences.find((group) =>
      group.members.some((item) => item.id === focusEventId)
    )?.event;
    if (event) setJoiningEventId(focusEventId);
    else setError('日程已不可用。');
  }, [focusEventId, snapshot, occurrences]);
  const mounted = useRef(true);
  const pending = useRef(false);
  const refresh = useCallback(async () => {
    assertActive();
    const [next, reminders, capability] = await Promise.all([
      apiGet<AgendaSnapshot>(path),
      apiGet<{ events: AgendaEvent[] }>(`${path}/due`),
      apiGet<AgendaCapabilities>(`${path}/capability`)
    ]);
    if (mounted.current) {
      setSnapshot(next);
      setDue(reminders.events);
      setCapabilities(capability);
    }
  }, [assertActive]);
  useEffect(() => {
    mounted.current = true;
    let loading = false;
    const load = async () => {
      if (loading || document.visibilityState === 'hidden') return;
      loading = true;
      try {
        await refresh();
        if (mounted.current) setError('');
      } catch (cause) {
        if (mounted.current) setError(message(cause));
      } finally {
        loading = false;
      }
    };
    void load();
    const interval = window.setInterval(() => void load(), 30_000);
    document.addEventListener('visibilitychange', load);
    return () => {
      mounted.current = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', load);
    };
  }, [refresh]);
  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      assertActive();
      await action();
      if (mounted.current) await refresh();
    } catch (cause) {
      if (mounted.current) setError(message(cause));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function card(event: AgendaEvent, reminder = false) {
    const source = snapshot?.sources.find((item) => item.id === event.sourceId);
    const members = occurrences.find((group) => group.event.id === event.id)?.members ?? [event];
    const sourceLabels = [
      ...new Set(
        members.map((member) => {
          const origin = snapshot?.sources.find((item) => item.id === member.sourceId);
          return origin ? agendaProviderLabels[origin.provider] : '日程';
        })
      )
    ].join(' · ');
    return (
      <article className="meeting-agenda-card" key={event.id}>
        <div>
          <span className="meeting-agenda-meta">
            {sourceLabels} · {agendaTimeLabel(event)}
          </span>
          <h3>{event.title}</h3>
          <p>
            {event.calendarMissing
              ? '暂不可用'
              : event.status === 'cancelled'
                ? '已取消'
                : !source?.enabled
                  ? '来源已停用'
                  : !event.joinUrl
                    ? '会议链接待确认'
                    : event.evidence === 'manual'
                      ? '手动整理'
                      : event.evidence === 'notification'
                        ? '来自通知'
                        : '来自日历'}
          </p>
        </div>
        <div className="meeting-agenda-actions">
          <Button
            disabled={
              busy ||
              (!event.meetingBinding &&
                (event.calendarMissing ||
                  event.status === 'cancelled' ||
                  !source?.enabled ||
                  (!event.joinUrl && !capabilities?.meetingSession)))
            }
            onClick={() =>
              void run(async () => {
                if (capabilities?.meetingSession && onOpenSession) {
                  const result =
                    event.meetingBinding?.state === 'ready'
                      ? { sessionId: event.meetingBinding.sessionId }
                      : await apiCommand<{ sessionId: string }>(path, {
                          action: 'prepare-meeting',
                          eventId: event.id
                        });
                  if (mounted.current) {
                    window.dispatchEvent(new Event('keeco-projects-changed'));
                    onOpenSession(result.sessionId);
                  }
                  return;
                }
                const result = await apiCommand<{ event: AgendaEvent }>(path, {
                  action: 'join',
                  eventId: event.id
                });
                if (mounted.current) setJoiningEventId(result.event.id);
              })
            }
          >
            {capabilities?.meetingSession && onOpenSession ? '会议会话' : '加入会议'}
          </Button>
          {reminder && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await apiCommand(path, {
                    action: 'dismiss',
                    eventId: event.id,
                    until: new Date(Date.now() + 10 * 60_000).toISOString()
                  });
                })
              }
            >
              10 分钟后提醒
            </Button>
          )}
        </div>
      </article>
    );
  }
  return (
    <section
      className={`meeting-agenda-page${embedded ? ' meeting-agenda-embedded' : ''}`}
      aria-label="日程安排"
    >
      <header className="meeting-agenda-header">
        {!embedded && <h1>日程</h1>}
        <div className="meeting-agenda-actions">
          <Button onClick={() => setDiscoveryForm(true)}>自动发现日历</Button>
          <Button disabled={busy} onClick={() => void run(async () => {})}>
            刷新
          </Button>
          <Button
            disabled={
              !snapshot?.sources.some((source) => source.enabled && source.connection === 'manual')
            }
            onClick={() => setImportForm(true)}
          >
            整理邀请
          </Button>
          <Button onClick={() => setSourceForm(true)}>手动添加</Button>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      {!snapshot && !error && <p role="status">正在读取日程…</p>}
      {!!due.length && (
        <section aria-label="会议提醒" aria-live="polite">
          <h2>即将开始</h2>
          {occurrences
            .filter((group) =>
              group.members.some((member) => due.some((event) => event.id === member.id))
            )
            .map((group) => card(group.event, true))}
        </section>
      )}
      <Tabs
        items={[
          {
            key: 'events',
            label: '日程列表',
            children: (
              <section aria-label="日程列表">
                {snapshot?.events.length ? (
                  occurrences
                    .filter(
                      (group) =>
                        !group.members.some((member) =>
                          due.some((reminder) => reminder.id === member.id)
                        )
                    )
                    .map((group) => card(group.event))
                ) : (
                  <p>暂无日程</p>
                )}
              </section>
            )
          },
          {
            key: 'sources',
            label: '日程来源',
            children: (
              <section aria-label="日程来源">
                {capabilities?.nativeReminders === 'failed' && (
                  <p role="status">系统提醒暂不可用，请检查客户端和通知权限。</p>
                )}
                {agendaProviders.map((item) => (
                  <article className="meeting-agenda-source" key={item}>
                    <h3>{agendaProviderLabels[item]}</h3>
                    {((item === 'feishu' && capabilities?.feishuCalendar) ||
                      (item === 'google' && capabilities?.googleCalendar) ||
                      (item === 'outlook' && capabilities?.outlookCalendar) ||
                      (item === 'dingtalk' && capabilities?.dingtalkCalendar) ||
                      (item === 'wecom' && capabilities?.wecomCalendar) ||
                      (item === 'tencent-meeting' && capabilities?.tencentMeetingCalendar)) && (
                      <Button
                        onClick={() =>
                          setConnectionForm(item as Exclude<AgendaProvider, 'system-calendar'>)
                        }
                      >
                        {item === 'feishu'
                          ? '连接飞书'
                          : item === 'google'
                            ? '连接 Google'
                            : item === 'outlook'
                              ? '连接 Outlook'
                              : item === 'dingtalk'
                                ? '连接钉钉'
                                : `连接${agendaProviderLabels[item]}`}
                      </Button>
                    )}
                    {item === 'system-calendar' && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const result = await apiGet<SystemCalendarReply>(
                              `${path}/system-calendars`
                            );
                            if (mounted.current) {
                              setCalendars(result);
                              setCalendarForm(true);
                            }
                          })
                        }
                      >
                        连接日历
                      </Button>
                    )}
                    {snapshot?.sources
                      .filter((source) => source.provider === item)
                      .map((source) => (
                        <div className="meeting-agenda-source-row" key={source.id}>
                          <div>
                            {source.label}
                            <p>
                              {source.enabled ? connectionLabel(source) : '已停用'}
                              {source.lastSyncedAt ? ` · ${time(source.lastSyncedAt)}` : ''}
                            </p>
                            {source.enabled && source.syncError && (
                              <p role="status">{source.syncError}</p>
                            )}
                          </div>
                          {(source.systemCalendarId || source.providerCalendar) &&
                            source.enabled && (
                              <Button
                                disabled={busy}
                                onClick={() =>
                                  void run(async () => {
                                    await apiCommand(path, {
                                      action: 'sync-calendar',
                                      sourceId: source.id
                                    });
                                  })
                                }
                              >
                                同步
                              </Button>
                            )}
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await apiCommand(path, {
                                  action: 'set-enabled',
                                  sourceId: source.id,
                                  enabled: !source.enabled
                                });
                              })
                            }
                          >
                            {source.enabled ? '停用' : '启用'}
                          </Button>
                        </div>
                      ))}
                    {!snapshot?.sources.some((source) => source.provider === item) && <p>未连接</p>}
                  </article>
                ))}
              </section>
            )
          }
        ]}
      />
      {discoveryForm && (
        <CalendarDiscoveryDialog
          assertActive={assertActive}
          onClose={() => setDiscoveryForm(false)}
          onConnected={refresh}
          onConnectProvider={(provider) => {
            returnToDiscovery.current = true;
            setDiscoveryForm(false);
            setConnectionForm(provider);
          }}
        />
      )}
      {connectionForm === 'wecom' || connectionForm === 'tencent-meeting' ? (
        <CaldavConnectionDialog
          key={connectionForm}
          provider={connectionForm}
          open
          onClose={() => {
            setConnectionForm(undefined);
            setDiscoveryForm(returnToDiscovery.current);
            returnToDiscovery.current = false;
          }}
          onConnected={refresh}
          assertActive={assertActive}
        />
      ) : (
        <CalendarConnectionDialog
          returnAfterAuthorization={returnToDiscovery.current}
          key={connectionForm ?? 'closed'}
          provider={connectionForm ?? 'feishu'}
          open={!!connectionForm}
          onClose={() => {
            setConnectionForm(undefined);
            setDiscoveryForm(returnToDiscovery.current);
            returnToDiscovery.current = false;
          }}
          onConnected={refresh}
          assertActive={assertActive}
        />
      )}
      <Modal
        title="系统日历"
        open={calendarForm}
        overlaySize="compact"
        onCancel={() => setCalendarForm(false)}
        footer={null}
      >
        <p>同步最近一天及未来 30 天的日程。</p>
        {calendars?.permission === 'granted' ? (
          calendars.calendars?.length ? (
            calendars.calendars.map((calendar) => (
              <div className="meeting-agenda-source-row" key={calendar.id}>
                <div>
                  <span>{calendar.title}</span>
                  <p>{calendar.account}</p>
                </div>
                <Button
                  disabled={
                    busy ||
                    snapshot?.sources.some(
                      (source) => source.enabled && source.systemCalendarId === calendar.id
                    )
                  }
                  onClick={() =>
                    void run(async () => {
                      await apiCommand(path, {
                        action: 'connect-calendar',
                        calendarId: calendar.id
                      });
                      if (mounted.current) setCalendarForm(false);
                    })
                  }
                >
                  {snapshot?.sources.some(
                    (source) => source.enabled && source.systemCalendarId === calendar.id
                  )
                    ? '已连接'
                    : '连接'}
                </Button>
              </div>
            ))
          ) : (
            <p>没有可用日历</p>
          )
        ) : calendars?.permission === 'not-determined' ? (
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await apiCommand<SystemCalendarReply>(path, {
                  action: 'authorize-calendar'
                });
                if (mounted.current) setCalendars(result);
              })
            }
          >
            授权读取日历
          </Button>
        ) : (
          <p>
            {calendars?.permission === 'unavailable'
              ? '当前客户端不支持系统日历'
              : '请在系统设置中允许 KeeCo 读取日历'}
          </p>
        )}
      </Modal>
      <Modal
        title="添加日程来源"
        open={sourceForm}
        overlaySize="compact"
        onCancel={() => setSourceForm(false)}
        footer={null}
      >
        <form
          className="meeting-agenda-form"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const result = await apiCommand<{ source: AgendaSource }>(path, {
                action: 'create-source',
                provider,
                label: label.trim() || agendaProviderLabels[provider]
              });
              if (mounted.current) {
                setSourceId(result.source.id);
                setSourceForm(false);
                setLabel('');
              }
            });
          }}
        >
          <label>
            平台
            <Select
              aria-label="平台"
              value={provider}
              onChange={setProvider}
              options={agendaProviders
                .filter((value) => value !== 'system-calendar')
                .map((value) => ({
                  value,
                  label: agendaProviderLabels[value]
                }))}
            />
          </label>
          <label>
            来源名称
            <Input
              aria-label="来源名称"
              maxLength={100}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="例如：我的工作日历"
            />
          </label>
          <p>仅手动整理邀请</p>
          <Button htmlType="submit" loading={busy}>
            添加
          </Button>
        </form>
      </Modal>
      <Modal
        title="整理会议邀请"
        open={importForm}
        overlaySize="standard"
        onCancel={() => setImportForm(false)}
        footer={null}
      >
        <form
          className="meeting-agenda-form"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              if (!sourceId) throw new Error('请选择来源。');
              await apiCommand(path, {
                action: 'create-event',
                sourceId,
                commandKey: commandKey.current,
                event: {
                  title,
                  text,
                  startsAt: startsAt ? new Date(startsAt).toISOString() : null,
                  endsAt: endsAt ? new Date(endsAt).toISOString() : null
                }
              });
              if (mounted.current) {
                setImportForm(false);
                setTitle('');
                setText('');
                commandKey.current = createClientIdempotencyKey('agenda-invitation');
                setStartsAt('');
                setEndsAt('');
              }
            });
          }}
        >
          <label>
            来源
            <Select
              aria-label="来源"
              value={sourceId || undefined}
              onChange={setSourceId}
              options={snapshot?.sources
                .filter((source) => source.enabled && source.connection === 'manual')
                .map((source) => ({ value: source.id, label: source.label }))}
            />
          </label>
          <label>
            会议主题
            <Input
              aria-label="会议主题"
              required
              maxLength={500}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label>
            邀请内容
            <Input.TextArea
              aria-label="邀请内容"
              rows={4}
              maxLength={20000}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="粘贴包含会议链接的邀请"
            />
          </label>
          <label>
            开始时间
            <Input
              aria-label="开始时间"
              type="datetime-local"
              value={startsAt}
              onChange={(event) => setStartsAt(event.target.value)}
            />
          </label>
          <label>
            结束时间
            <Input
              aria-label="结束时间"
              type="datetime-local"
              value={endsAt}
              onChange={(event) => setEndsAt(event.target.value)}
            />
          </label>
          <p>使用本机时区</p>
          <Button htmlType="submit" loading={busy}>
            保存日程
          </Button>
        </form>
      </Modal>
      <Modal
        title={joining?.title ?? '加入会议'}
        open={!!joining}
        overlaySize="compact"
        onCancel={() => setJoiningEventId(undefined)}
        footer={null}
      >
        <p>{time(joining?.startsAt ?? null)}</p>
        {joining?.calendarMissing ? (
          <p role="status">日程暂不可用</p>
        ) : joining?.status === 'cancelled' ? (
          <p role="status">已取消</p>
        ) : joining &&
          !snapshot?.sources.find((source) => source.id === joining.sourceId)?.enabled ? (
          <p role="status">来源已停用</p>
        ) : null}
        {capabilities?.meetingSession && onOpenSession ? (
          <>
            <Button
              disabled={
                busy ||
                (!joining?.meetingBinding &&
                  (joining?.calendarMissing ||
                    joining?.status === 'cancelled' ||
                    !snapshot?.sources.find((source) => source.id === joining?.sourceId)?.enabled))
              }
              onClick={() =>
                void run(async () => {
                  const result =
                    joining?.meetingBinding?.state === 'ready'
                      ? { sessionId: joining.meetingBinding.sessionId }
                      : await apiCommand<{ sessionId: string }>(path, {
                          action: 'prepare-meeting',
                          eventId: joining!.id
                        });
                  if (mounted.current) onOpenSession(result.sessionId);
                })
              }
            >
              进入会议会话
            </Button>
          </>
        ) : (
          <p>会议会话暂不可用</p>
        )}
        {!capabilities?.meetingSession &&
          joining?.joinUrl &&
          joining.status !== 'cancelled' &&
          snapshot?.sources.find((source) => source.id === joining.sourceId)?.enabled && (
            <a
              href={joining.joinUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setJoiningEventId(undefined)}
            >
              打开会议
            </a>
          )}
      </Modal>
    </section>
  );
}
