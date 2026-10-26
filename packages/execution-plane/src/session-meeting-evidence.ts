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
  if (
    !['session.meeting.read', 'session.meeting.next', 'session.meeting.update'].includes(
      evidence.tool
    ) ||
    !evidence.arguments
  )
    throw new Error('meeting_evidence_unsupported');
  const argumentsValue = JSON.parse(evidence.arguments.content);
  const recorded = JSON.parse(evidence.result.content) as MeetingEvidencePage;
  if (evidence.tool === 'session.meeting.update' || String(recorded.status) === 'input_pending') {
    await read(run, { after: 0, through: 0 }, signal, evidence.callId);
    return;
  }
  const query = meetingEvidenceQuery.parse(
    evidence.tool === 'session.meeting.next'
      ? { after: argumentsValue.after, through: recorded.through }
      : argumentsValue
  );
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

/** Native meeting tools use the same per-call authorization as the existing read tool. */
export function createSessionMeetingTaskTools(
  permissions: CapabilityPermissions,
  resolve: () => Pick<import('@keeco/plugins/builtin/meeting').MeetingService, 'next' | 'update'>
): NonNullable<SessionRuntimeHost['meetingTask']> {
  const authorize = async (
    run: RunRecord,
    tool: string,
    input: Record<string, unknown>,
    callId: string
  ) => {
    const principal = run.input.principal;
    const sessionId = run.input.sessionContext?.sessionId;
    if (!principal || principal.subject.kind !== 'user' || !sessionId)
      throw new Error('meeting_session_authority_required');
    await permissions.assertCall(run, tool, input, callId);
    const { accountId } = await permissions.identity(permissionSource(principal));
    return {
      sessionId,
      actor: {
        accountId,
        tenantId: principal.tenantId,
        userId: principal.subject.id,
        ...(principal.accountAuthentication
          ? { accountAuthentication: principal.accountAuthentication }
          : {})
      }
    };
  };
  return {
    async next(run, after, signal, callId) {
      const input = { after };
      const { actor, sessionId } = await authorize(run, 'session.meeting.next', input, callId);
      const revalidate = async () => {
        signal.throwIfAborted();
        const current = await authorize(run, 'session.meeting.next', input, callId);
        if (current.actor.accountId !== actor.accountId)
          throw new Error('meeting_account_authority_changed');
      };
      const result = await resolve().next(actor, sessionId, after, signal, revalidate, run.id);
      await revalidate();
      return result;
    },
    async update(run, input, signal, callId) {
      signal.throwIfAborted();
      const { actor, sessionId } = await authorize(run, 'session.meeting.update', input, callId);
      return resolve().update(actor, sessionId, input, {
        runId: run.id,
        callId,
        modelId: run.binding?.model?.identifier ?? 'unknown'
      });
    }
  };
}
