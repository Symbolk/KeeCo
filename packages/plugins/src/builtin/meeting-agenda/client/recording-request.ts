import type { SpeechAudioSource } from '@keeco/components/advanced/meetingAudioSource';

export interface AgendaRecordingRequest {
  eventId: string;
  audioSource: 'microphone' | 'system-and-microphone';
  audio?: SpeechAudioSource;
  externalOpened: boolean;
}
// One explicit click, scoped to the authenticated account and authoritative session.
// Never persist permission to record: reload/back navigation must not start a microphone.
let pending:
  | {
      accountId: string;
      sessionId: string;
      request: AgendaRecordingRequest;
      timer: ReturnType<typeof setTimeout>;
    }
  | undefined;
export function queueAgendaRecording(
  accountId: string,
  sessionId: string,
  request: AgendaRecordingRequest
) {
  pending?.request.audio?.dispose();
  clearTimeout(pending?.timer);
  pending = {
    accountId,
    sessionId,
    request,
    timer: setTimeout(() => {
      pending?.request.audio?.dispose();
      pending = undefined;
    }, 30_000)
  };
}
export function takeAgendaRecording(accountId: string, sessionId: string) {
  if (!pending || pending.accountId !== accountId || pending.sessionId !== sessionId) return;
  const value = pending;
  pending = undefined;
  clearTimeout(value.timer);
  return value.request;
}
