import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgendaEvent } from '@keeco/contracts';
import type { UnifiedMeeting } from '@keeco/plugins/builtin/meeting/client';
import { Button } from '@keeco/components/basic';
import { apiGet, apiCommand } from '@keeco/shared/api/client';

export interface AgendaHandoffProps {
  accountId: string;
  sessionId: string;
  meeting: Pick<
    UnifiedMeeting,
    'start' | 'recording' | 'busy' | 'startError' | 'setOpen' | 'audioSource'
  >;
  assertActive: () => void;
}

/** A contribution inside the existing meeting controls. It never owns a second recorder. */
export default function AgendaHandoff({
  accountId,
  sessionId,
  meeting,
  assertActive
}: AgendaHandoffProps) {
  const [handoff, setHandoff] = useState<{ event: AgendaEvent; nativeLaunch: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [launchRequested, setLaunchRequested] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const scope = useMemo(() => ({}), [accountId, sessionId]);
  const active = useRef<object | null>(scope);
  active.current = scope;
  const current = () => active.current === scope;
  const pending = useRef(false);
  useEffect(() => {
    let stopped = false;
    active.current = scope;
    pending.current = false;
    setHandoff(undefined);
    setBusy(false);
    setError('');
    setLoadError('');
    setLaunchRequested(false);
    void apiGet<{ event: AgendaEvent | null; nativeLaunch: boolean }>(
      `/api/v1/meeting-agenda/sessions/${encodeURIComponent(sessionId)}`
    )
      .then((value) => {
        if (!stopped && current())
          setHandoff(
            value.event ? { event: value.event, nativeLaunch: value.nativeLaunch } : undefined
          );
      })
      .catch((cause) => {
        if (!stopped && current())
          setLoadError(cause instanceof Error ? cause.message : '日程关联读取失败');
      });
    return () => {
      stopped = true;
      if (current()) active.current = null;
    };
  }, [scope, attempt]);
  if (loadError)
    return (
      <section className="meeting-agenda-handoff" role="alert">
        <span>{loadError}</span>
        <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
      </section>
    );
  if (!handoff) return null;
  async function join() {
    if (!handoff || pending.current || meeting.recording || meeting.busy) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      assertActive();
      meeting.setOpen(true);
      await meeting.start({
        beforeCapture: async () => {
          if (!current()) throw new Error('会议页面已关闭');
          assertActive();
          await apiCommand('/api/v1/meeting-agenda', {
            action: 'launch-meeting',
            eventId: handoff.event.id,
            sessionId
          });
          if (!current()) throw new Error('会议页面已关闭');
          assertActive();
          setLaunchRequested(true);
        }
      });
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : '无法加入会议，请重试。');
    } finally {
      if (current()) {
        pending.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <section className="meeting-agenda-handoff" aria-label="日程会议卡片">
      <div>
        <strong>{handoff.event.title}</strong>
        <p>
          {meeting.audioSource === 'system-and-microphone'
            ? '录制系统声音＋麦克风'
            : '仅录制麦克风，不含系统音频'}
        </p>
      </div>
      {launchRequested && (
        <p role="status">
          请在会议应用中确认加入 · {meeting.recording ? '正在录制' : '尚未开始录制'}。
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {meeting.startError && <p role="alert">会议录制未启动：{meeting.startError}</p>}
      {handoff.event.joinUrl && handoff.nativeLaunch ? (
        <Button
          disabled={
            busy ||
            meeting.busy ||
            meeting.recording ||
            handoff.event.calendarMissing ||
            handoff.event.status === 'cancelled'
          }
          onClick={() => void join()}
        >
          {meeting.recording ? '正在录制' : busy ? '正在加入…' : '加入并开始录制'}
        </Button>
      ) : handoff.event.joinUrl ? (
        <p>当前客户端不支持联动入会</p>
      ) : null}
    </section>
  );
}
