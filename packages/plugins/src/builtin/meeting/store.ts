import type { SessionMeeting } from '@keeco/contracts';

export interface MeetingCall {
  id: string;
  sessionId: string;
  accountId: string;
  modelId: string;
  through: number;
  final: boolean;
}
export interface MeetingStore {
  /** Serialize a session's mutations. The callback receives the locked transaction. */
  coordinate<T>(sessionId: string, action: (store: MeetingStore) => Promise<T>): Promise<T>;
  read(sessionId: string): Promise<{ accountId: string; meeting: SessionMeeting } | null>;
  save(accountId: string, record: SessionMeeting): Promise<void>;
  startCall(call: MeetingCall): Promise<void>;
  finishCall(
    id: string,
    status: 'succeeded' | 'failed',
    fingerprint?: string,
    usage?: unknown
  ): Promise<boolean>;
  hasRunningCall(sessionId: string): Promise<boolean>;
}
