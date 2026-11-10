import { PersonalEventDialog } from './personal-event';
import { ManualEventDialog } from './manual-event';
import { AgendaSourceStatus } from './source-status';
import type { AgendaRecordingRequest } from './recording-request';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  supportedAgendaProviders,
  type AgendaEvent,
  type AgendaProvider,
  type AgendaSnapshot
} from '@keeco/contracts';
import type { AgendaCapabilities } from '@keeco/contracts';
import { Button, Tabs } from '@keeco/components/basic';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { CalendarConnectionDialog } from './calendar-connection';
import { CaldavConnectionDialog } from './caldav-connection';
import { TencentConnectionDialog } from './tencent-connection';
import { InvitationDialog } from './invitation';
import { AgendaProviderLabel } from './provider-label';
import { OpenMeetingButton } from './open-meeting';
import { AgendaEventCard, agendaHasEnded as hasEnded } from './card';
import { groupAgendaOccurrences } from '../occurrences';
import { useSearchParams } from 'react-router-dom';

const path = '/api/v1/meeting-agenda';

const message = (cause: unknown) =>
  cause instanceof Error && cause.message !== 'Request could not be completed'
    ? cause.message
    : '日程操作失败，请重试。';
export default function AgendaPage({
  assertActive,
  onOpenSession,
  onRecord,
  embedded = false,
  focusEventId
}: {
  embedded?: boolean;
  focusEventId?: string;
  assertActive: () => void;
  onOpenSession?: (sessionId: string) => void;
  onRecord?: (sessionId: string, request: AgendaRecordingRequest) => void;
}) {
  const [params, setParams] = useSearchParams();
  const [snapshot, setSnapshot] = useState<AgendaSnapshot>();
  const [syncingSourceId, setSyncingSourceId] = useState<string>();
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
  const [manualForm, setManualForm] = useState(params.get('create') === '1');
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
        layout="row"
        source={source}
        providers={providers}
        busy={busy}
        nativeLaunch={capabilities?.nativeLaunch}
        onRecord={capabilities?.meetingSession ? onRecord : undefined}
        assertActive={assertActive}
      >
        {(event.meetingBinding || !event.joinUrl) &&
          capabilities?.meetingSession &&
          onOpenSession && (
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
          <Button
            type="primary"
            disabled={!capabilities?.manualCreate}
            onClick={() => setManualForm(true)}
          >
            新建日程
          </Button>
          <Button
            variant="outlined"
            disabled={capabilities?.textParsing === false}
            onClick={() => setImportForm(true)}
          >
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
        activeKey={params.get('tab') === 'sources' ? 'sources' : 'events'}
        onChange={(tab) =>
          setParams(
            (previous) => {
              const next = new URLSearchParams(previous);
              next.set('tab', tab);
              return next;
            },
            { replace: true }
          )
        }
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
                    <Button
                      type="text"
                      disabled={capabilities?.externalSourcesAvailable === false}
                      onClick={() => setConnectionForm(item)}
                    >
                      {item === 'feishu' ? '添加飞书日历' : '添加腾讯会议来源'}
                    </Button>
                    {snapshot?.sources
                      .filter((source) => source.provider === item)
                      .map((source) => (
                        <div className="meeting-agenda-source-row" key={source.id}>
                          <div>
                            {source.label}
                            <p>
                              <AgendaSourceStatus
                                source={source}
                                syncing={syncingSourceId === source.id}
                              />
                            </p>
                          </div>
                          {source.providerCalendar && source.enabled && (
                            <Button
                              type="text"
                              disabled={busy}
                              onClick={() =>
                                void run(async () => {
                                  setSyncingSourceId(source.id);
                                  try {
                                    await apiCommand(path, {
                                      action: 'sync-calendar',
                                      sourceId: source.id
                                    });
                                  } finally {
                                    setSyncingSourceId(undefined);
                                  }
                                })
                              }
                            >
                              {source.syncError ? '重试' : '同步'}
                            </Button>
                          )}
                          {source.enabled &&
                            (source.connection === 'disconnected' ||
                              source.syncErrorKind === 'authorization' ||
                              source.syncErrorKind === 'client' ||
                              (source.connection === 'error' && !source.providerCalendar)) && (
                              <Button
                                type="text"
                                disabled={busy}
                                onClick={() => setConnectionForm(item)}
                              >
                                重新授权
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
                    {capabilities?.externalSourcesAvailable === false ? (
                      <p>外部应用授权尚未接通</p>
                    ) : (
                      !snapshot?.sources.some((source) => source.provider === item) && <p>未连接</p>
                    )}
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
      <ManualEventDialog
        open={manualForm}
        onClose={() => setManualForm(false)}
        onSaved={() => {
          setManualForm(false);
          void run(async () => {});
        }}
        assertActive={assertActive}
      />
      <InvitationDialog
        open={importForm}
        onClose={() => setImportForm(false)}
        onSaved={() => {
          setImportForm(false);
          void run(async () => {});
        }}
        assertActive={assertActive}
      />
      {joining &&
        (snapshot?.sources.find((s) => s.id === joining.sourceId)?.provider === 'keeco' ? (
          <PersonalEventDialog
            key={joining.id}
            event={joining}
            onClose={() => setJoiningEventId(undefined)}
            onSaved={() => void refresh()}
          />
        ) : (
          <OpenMeetingButton
            key={joining.id}
            dialogOnly
            onClose={() => setJoiningEventId(undefined)}
            eventId={joining.id}
            nativeLaunch={capabilities?.nativeLaunch}
            title={joining.title}
            onRecord={capabilities?.meetingSession ? onRecord : undefined}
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
        ))}
    </section>
  );
}
