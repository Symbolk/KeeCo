import type { SessionMeeting } from '@keeco/contracts';
import type { MeetingActor } from './service.js';

/** Private delivery metadata. Proof references contain no credential/token secrets.
 * Revalidated on recovery; never returned by the meeting API. Not a task lifecycle. */
export interface MeetingResearchDelivery {
  actor: MeetingActor;
  nextAttemptAt: string;
  attempts: number;
}
export function publicMeeting(
  body: SessionMeeting & { _researchDelivery?: unknown }
): SessionMeeting {
  const { _researchDelivery: _private, ...meeting } = body;
  return meeting;
}

export interface MeetingStore {
  /** Serialize a session's mutations. The callback receives the locked transaction. */
  coordinate<T>(sessionId: string, action: (store: MeetingStore) => Promise<T>): Promise<T>;
  read(sessionId: string): Promise<{ accountId: string; meeting: SessionMeeting } | null>;
  save(
    accountId: string,
    record: SessionMeeting,
    delivery?: MeetingResearchDelivery | null
  ): Promise<void>;
  list(accountId: string, after: string | undefined, limit: number): Promise<SessionMeeting[]>;
  pendingResearch(now: string, limit: number): Promise<string[]>;
  delivery(sessionId: string): Promise<MeetingResearchDelivery | null>;
  saveDelivery(sessionId: string, delivery: MeetingResearchDelivery | null): Promise<void>;
}
