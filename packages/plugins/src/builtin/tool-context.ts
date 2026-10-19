import type { RunRecord } from '@keeco/agent-runtime';

/**
 * The trusted context every Session-scoped builtin tool derives from the run.
 * Nothing here is model-supplied: tenant, principal, session and the invocation
 * key all come from the sealed run and its dispatch.
 */
export interface SessionToolContext {
  sessionId: string;
  scope: { tenantId: string; workspaceId: string };
  actor: {
    type: 'human';
    id: string;
    authorityCeiling: {
      tenantId: string;
      workspaceId: string;
      executionBinding: RunRecord['binding'];
      historyFromInputSeq: number | undefined;
    };
  };
  callId: string;
  key: string;
}

export function sessionToolContext(
  run: RunRecord,
  dispatch?: { readonly callId: string }
): SessionToolContext {
  const principal = run.input.principal;
  if (!principal || principal.subject.kind !== 'user') throw new Error('native_tool_user_required');
  const sessionId = run.input.sessionContext?.sessionId;
  if (!sessionId || !dispatch?.callId) throw new Error('session_tool_context_required');
  return {
    sessionId,
    scope: { tenantId: principal.tenantId, workspaceId: run.workspaceId },
    actor: {
      type: 'human',
      id: principal.subject.id,
      authorityCeiling: {
        tenantId: principal.tenantId,
        workspaceId: run.workspaceId,
        executionBinding: run.binding,
        historyFromInputSeq: run.input.sessionContext!.sourceInputSeq
      }
    },
    callId: dispatch.callId,
    key: `${run.id}:${dispatch.callId}`
  };
}
