import type { ParticipantRecord } from './domain.js';

/**
 * US08 re-root bridge (contract §6): the structural port through which a
 * session-bound collaboration mirrors participation into the unified
 * session's membership surface. The collaboration package stays independent
 * of the session package — the composition root (app.ts) supplies the real
 * adapter, built on `SessionParticipants` + `participantRoleToSessionRole`,
 * so the gate chain, the minimal default scope (no history grant, boundary
 * at the join head — B02) and the policy_revision bump live in exactly ONE
 * place. 委托不是 membership (B09): delegation child runs never arrive here,
 * and service principals are not mirrored — they are runtime identities.
 */

export interface SessionJoinMirror {
  /**
   * Mirror one ACTIVE collaboration participant into the bound session.
   * Called after the collaboration row commits; the adapter maps
   * owner→owner (only when the session lacks one), coordinator/contributor
   * →editor, reviewer→reviewer, observer→viewer, with the minimal default
   * reading scope unless the inviter explicitly widened it.
   */
  mirrorJoin(input: {
    collaborationId: string;
    sessionId: string;
    participant: ParticipantRecord;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    reason?: string;
  }): Promise<{ outcome: 'mirrored' | 'duplicate' | 'skipped'; detail?: string }>;

  /** Mirror a participation removal; revocation narrows open streams via
   * policy_revision + the store's own membership guard. */
  mirrorLeave(input: {
    collaborationId: string;
    sessionId: string;
    participant: ParticipantRecord;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
  }): Promise<{ outcome: 'mirrored' | 'skipped'; detail?: string }>;
}
