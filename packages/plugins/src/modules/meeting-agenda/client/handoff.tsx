import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  peekAgendaRecording,
  takeAgendaRecording,
  type AgendaRecordingRequest
} from './recording-request';
import type { AgendaEvent } from '@keeco/contracts';
import type { UnifiedMeeting } from '@keeco/plugins/meeting/client';
import { Button } from '@keeco/components/basic';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';

function agendaPluginUnavailable(cause: unknown) {
  if (cause instanceof ApiError && apiProblemCode(cause) === 'plugin_unavailable') return true;
  const message =
    cause instanceof ApiError ? cause.originalMessage : cause instanceof Error ? cause.message : '';
  return message.startsWith('日程插件暂不可用');
}

/** Agenda handoff or a meeting already on this session. Plugin mount is not either of those. */
function sessionCarriesAgendaOrMeeting(
  subjectId: string,
  sessionId: string,
  meeting: { open?: boolean; recording: boolean; record?: unknown }
) {
  return Boolean(
    peekAgendaRecording(subjectId, sessionId) || meeting.open || meeting.recording || meeting.record
  );
}

export interface AgendaHandoffProps {
  subjectId: string;
  sessionId: string;
  meeting: Pick<
    UnifiedMeeting,
    'start' | 'recording' | 'busy' | 'startError' | 'setOpen' | 'audioSource'
  > & { record?: UnifiedMeeting['record']; open?: boolean };
  assertActive: () => void;
}

/** A contribution inside the existing meeting controls. It never owns a second recorder. */
export default function AgendaHandoff({
  subjectId,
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
  const scope = useMemo(() => ({}), [subjectId, sessionId]);
  const active = useRef<object | null>(scope);
  active.current = scope;
  const current = () => active.current === scope;
  const pending = useRef(false);
  const carriesAgendaOrMeeting = sessionCarriesAgendaOrMeeting(subjectId, sessionId, meeting);
  useEffect(() => {
    let stopped = false;
    active.current = scope;
    pending.current = false;
    setHandoff(undefined);
    setBusy(false);
    setError('');
    setLoadError('');
    setLaunchRequested(false);
    void apiGet<{ meetingSession: boolean }>('/api/v1/meeting-agenda/capability')
      .then((capability) => {
        if (stopped || !current() || capability.meetingSession !== true) return null;
        return apiGet<{ event: AgendaEvent | null; nativeLaunch: boolean }>(
          `/api/v1/meeting-agenda/sessions/${encodeURIComponent(sessionId)}`
        );
      })
      .then((value) => {
        if (!stopped && current())
          setHandoff(
            value?.event ? { event: value.event, nativeLaunch: value.nativeLaunch } : undefined
          );
      })
      .catch((cause) => {
        if (stopped || !current()) return;
        // Plugin mount belongs to the plugin center. Only a session that already
        // carries an agenda handoff or a meeting keeps that failure here.
        if (agendaPluginUnavailable(cause) && !carriesAgendaOrMeeting) return;
        setLoadError(cause instanceof Error ? cause.message : '日程关联读取失败');
      });
    return () => {
      stopped = true;
      if (current()) active.current = null;
    };
  }, [scope, attempt, carriesAgendaOrMeeting]);
  useEffect(() => {
    if (!handoff || meeting.busy || meeting.recording || pending.current) return;
    const request = takeAgendaRecording(subjectId, sessionId);
    if (!request) return;
    if (request.eventId !== handoff.event.id) {
      request.audio?.dispose();
      setError('会议关联已变化，请重新打开日程。');
      return;
    }
    void join(request);
  }, [handoff, meeting.busy, meeting.recording, subjectId, sessionId]);
  if (loadError)
    return (
      <StatusNotice as="section" tone="error" className="meeting-agenda-handoff" role="alert">
        <span>{loadError}</span>
        <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
      </StatusNotice>
    );
  if (!handoff) return null;
  async function join(request?: AgendaRecordingRequest) {
    if (!handoff || pending.current || meeting.recording || meeting.busy) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      assertActive();
      meeting.setOpen(true);
      await meeting.start({
        preparedAudio: request?.audio,
        audioSource: request?.audioSource,
        beforeCapture: async () => {
          if (!current()) throw new Error('会议页面已关闭');
          assertActive();
          await apiCommand(
            '/api/v1/meeting-agenda',
            request?.externalOpened || !handoff.nativeLaunch
              ? { action: 'join', eventId: handoff.event.id }
              : { action: 'launch-meeting', eventId: handoff.event.id, sessionId }
          );
          if (!current()) throw new Error('会议页面已关闭');
          assertActive();
          setLaunchRequested(true);
        }
      });
    } catch (cause) {
      request?.audio?.dispose();
      if (current()) setError(cause instanceof Error ? cause.message : '无法加入会议，请重试。');
    } finally {
      if (current()) {
        pending.current = false;
        setBusy(false);
      }
    }
  }
  if (meeting.recording || (meeting.record && !meeting.startError && !error && !busy)) return null;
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
        <StatusNotice as="p" tone="loading" role="status">
          请在会议应用中确认加入 · {meeting.recording ? '正在录制' : '尚未开始录制'}。
        </StatusNotice>
      )}
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      )}
      {meeting.startError && (
        <StatusNotice as="p" tone="error" role="alert">
          会议录制未启动：{meeting.startError}
        </StatusNotice>
      )}
      {handoff.event.joinUrl ? (
        <Button
          type="primary"
          disabled={
            busy ||
            meeting.busy ||
            meeting.recording ||
            handoff.event.calendarMissing ||
            handoff.event.status === 'cancelled'
          }
          onClick={() => void join()}
        >
          {meeting.recording
            ? '正在录制'
            : busy
              ? '正在开启…'
              : handoff.nativeLaunch
                ? '加入并开始录制'
                : '开始会议记录'}
        </Button>
      ) : null}
    </section>
  );
}
