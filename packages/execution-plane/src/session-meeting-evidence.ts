import type { SessionRuntimeHost } from '@keeco/plugins/builtin/sessions';
import type {
  MeetingActor,
  MeetingEvidenceQuery,
  MeetingEvidencePage
} from '@keeco/plugins/builtin/meeting';
import { permissionSource } from '@keeco/plugins/builtin';
import type { CapabilityPermissions } from './capability-permissions.js';
import { isDeepStrictEqual } from 'node:util';
import type { RunRecord, RunToolEvidence } from '@keeco/agent-runtime';
import { meetingEvidenceQuery } from '@keeco/plugins/builtin/meeting';

/** A receipt is not a permission grant. Re-read current authority before replaying it. */
export async function authorizeSessionMeetingReceipt(
  read: NonNullable<SessionRuntimeHost['meetingEvidence']>,
  run: RunRecord,
  evidence: RunToolEvidence,
  signal?: AbortSignal
) {
  if (evidence.tool !== 'session.meeting.read' || !evidence.arguments)
    throw new Error('meeting_evidence_unsupported');
  const query = meetingEvidenceQuery.parse(JSON.parse(evidence.arguments.content));
  const recorded = JSON.parse(evidence.result.content) as MeetingEvidencePage;
  const current = await read(run, query, signal, evidence.callId);
  if (
    recorded.meetingId !== current.meetingId ||
    recorded.section !== current.section ||
    !isDeepStrictEqual(recorded.captureIssues ?? [], current.captureIssues ?? []) ||
    !Array.isArray(recorded.items) ||
    !isDeepStrictEqual(recorded.items, current.items.slice(0, recorded.items.length)) ||
    (recorded.section !== 'transcript' && recorded.revision !== current.revision)
  )
    throw new Error('meeting_evidence_source_changed');
}

/** All scope comes from the sealed run and current identity authority, never model arguments. */
export function createSessionMeetingEvidenceReader(
  permissions: CapabilityPermissions,
  read: (
    actor: MeetingActor,
    sessionId: string,
    query: MeetingEvidenceQuery
  ) => Promise<MeetingEvidencePage>
): NonNullable<SessionRuntimeHost['meetingEvidence']> {
  return async (run, query, signal, callId) => {
    const principal = run.input.principal;
    const sessionId = run.input.sessionContext?.sessionId;
    if (!principal || principal.subject.kind !== 'user' || !sessionId)
      throw new Error('meeting_session_authority_required');
    signal?.throwIfAborted();
    await permissions.assertCall(run, 'session.meeting.read', query, callId);
    const source = permissionSource(principal);
    const { accountId } = await permissions.identity(source);
    const result = await read(
      {
        accountId,
        tenantId: principal.tenantId,
        userId: principal.subject.id,
        ...(principal.accountAuthentication
          ? { accountAuthentication: principal.accountAuthentication }
          : {})
      },
      sessionId,
      query
    );
    signal?.throwIfAborted();
    await permissions.assertCall(run, 'session.meeting.read', query, callId);
    if ((await permissions.identity(source)).accountId !== accountId)
      throw new Error('meeting_account_authority_changed');
    return result;
  };
}
