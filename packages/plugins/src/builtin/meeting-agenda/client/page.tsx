import { time } from './time';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  agendaProviderLabels,
  supportedAgendaProviders,
  type AgendaEvent,
  type AgendaProvider,
  type AgendaSnapshot,
  type AgendaSource
} from '@keeco/contracts';
import type { AgendaCapabilities } from '@keeco/contracts';
import { Button, Modal, Tabs } from '@keeco/components/basic';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { CalendarConnectionDialog } from './calendar-connection';
import { CaldavConnectionDialog } from './caldav-connection';
import { TencentConnectionDialog } from './tencent-connection';
import { InvitationDialog } from './invitation';
import { AgendaProviderLabel } from './provider-label';
import { OpenMeetingButton } from './open-meeting';
import { AgendaEventCard, agendaHasEnded as hasEnded } from './card';
import { groupAgendaOccurrences } from '../occurrences';

const path = '/api/v1/meeting-agenda';

const message = (cause: unknown) =>
  cause instanceof Error && cause.message !== 'Request could not be completed'
    ? cause.message
    : '日程操作失败，请重试。';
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
  const [connectionForm, setConnectionForm] = useState<'feishu' | 'tencent-meeting'>();
  const [importForm, setImportForm] = useState(false);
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
      // A failed sync may have updated the source state; keep it visible without another click.
      if (mounted.current) {
        try {
          await refresh();
        } catch {
          /* Retain existing cards if the server is unavailable. */
        }
        if (mounted.current) setError(message(cause));
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function card(event: AgendaEvent, reminder = false) {
    const source = snapshot?.sources.find((item) => item.id === event.sourceId);
    const members = occurrences.find((group) => group.event.id === event.id)?.members ?? [event];
    const providers = members
      .map((member) => snapshot?.sources.find((item) => item.id === member.sourceId)?.provider)
      .filter((provider): provider is AgendaProvider => !!provider);
    const ended = hasEnded(event);
    return (
      <AgendaEventCard
        key={event.id}
        event={event}
        source={source}
        providers={providers}
        busy={busy}
        nativeLaunch={capabilities?.nativeLaunch}
        assertActive={assertActive}
      >
        {capabilities?.meetingSession && onOpenSession && (
          <Button
            type="text"
            disabled={
              busy ||
              (!event.meetingBinding &&
                (event.calendarMissing ||
                  event.status === 'cancelled' ||
                  ended ||
                  !source?.enabled ||
                  (source.providerCalendar && source.connection !== 'connected') ||
                  (!event.joinUrl && !capabilities?.meetingSession)))
            }
            onClick={() =>
              void run(async () => {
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
              })
            }
          >
            会议会话
          </Button>
        )}
        {reminder && (
          <Button
            type="text"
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
      </AgendaEventCard>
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
          <Button type="text" onClick={() => setImportForm(true)}>
            文本生成日程
          </Button>
          <Button type="text" disabled={busy} onClick={() => void run(async () => {})}>
            刷新
          </Button>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      {!snapshot && !error && <p role="status">正在读取日程…</p>}
      {!!due.length && (
        <section aria-label="会议提醒" aria-live="polite">
          <h2>即将开始</h2>
          <div className="meeting-agenda-grid">
            {occurrences
              .filter((group) =>
                group.members.some((member) => due.some((event) => event.id === member.id))
              )
              .map((group) => card(group.event, true))}
          </div>
        </section>
      )}
      <Tabs
        items={[
          {
            key: 'events',
            label: '日程列表',
            children: (
              <section aria-label="日程列表" className="meeting-agenda-grid">
                {!snapshot ? null : snapshot.events.length ? (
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
                {supportedAgendaProviders.map((item) => (
                  <article className="meeting-agenda-source" key={item}>
                    <h3>
                      <AgendaProviderLabel providers={[item]} />
                    </h3>
                    <Button type="text" onClick={() => setConnectionForm(item)}>
                      连接{agendaProviderLabels[item]}
                    </Button>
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
                          {source.providerCalendar && source.enabled && (
                            <Button
                              type="text"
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
                            type="text"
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
      {connectionForm === 'tencent-meeting' &&
        (capabilities?.tencentMeetingCli ? (
          <TencentConnectionDialog
            onClose={() => setConnectionForm(undefined)}
            onConnected={refresh}
            assertActive={assertActive}
          />
        ) : (
          <CaldavConnectionDialog
            provider="tencent-meeting"
            open
            onClose={() => setConnectionForm(undefined)}
            onConnected={refresh}
            assertActive={assertActive}
          />
        ))}
      {connectionForm === 'feishu' && (
        <CalendarConnectionDialog
          provider="feishu"
          open
          onClose={() => setConnectionForm(undefined)}
          onConnected={refresh}
          assertActive={assertActive}
        />
      )}
      <InvitationDialog
        open={importForm}
        onClose={() => setImportForm(false)}
        onSaved={() => {
          setImportForm(false);
          void run(async () => {});
        }}
        assertActive={assertActive}
      />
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
        ) : joining && hasEnded(joining) ? (
          <p role="status">已结束</p>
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
                    (joining && hasEnded(joining)) ||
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
        {joining && (
          <OpenMeetingButton
            key={joining.id}
            eventId={joining.id}
            nativeLaunch={capabilities?.nativeLaunch}
            directJoin={
              !!(
                capabilities?.nativeLaunch &&
                joining.meetingCode &&
                snapshot?.sources.some(
                  (source) =>
                    source.id === joining.sourceId && source.provider === 'tencent-meeting'
                )
              )
            }
            disabled={
              !!(
                busy ||
                joining.calendarMissing ||
                hasEnded(joining) ||
                !joining.joinUrl ||
                joining.status === 'cancelled' ||
                !snapshot?.sources.some(
                  (source) =>
                    source.id === joining.sourceId &&
                    source.enabled &&
                    (!source.providerCalendar || source.connection === 'connected')
                )
              )
            }
            assertActive={assertActive}
          />
        )}
      </Modal>
    </section>
  );
}
