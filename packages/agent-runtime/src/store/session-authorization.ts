import { h2hAllows } from '@keeco/contracts';
import type { PoolClient } from 'pg';
import type { RunRecord } from '../domain/state.js';

/** Shared by both execution paths; Session permission is not a model grant. */
export async function revalidateSessionRun(
  database: Pick<PoolClient, 'query'>,
  runId: string
): Promise<{ ok: true } | { ok: false; reason: string; message: string }> {
  const result = await database.query<{
    tenant_id: string;
    workspace_id: string;
    session_id: string | null;
    stop_epoch: string | null;
    run_role: string | null;
    idempotency_key: string;
    input: RunRecord['input'];
    binding: RunRecord['binding'];
    h2h: boolean;
  }>(
    `SELECT tenant_id, workspace_id, to_jsonb(r)->>'session_id' AS session_id,
      to_jsonb(r)->>'session_stop_epoch' AS stop_epoch,
      to_jsonb(r)->>'run_role' AS run_role, idempotency_key, input, binding,
      EXISTS(SELECT 1 FROM session_aliases a WHERE a.session_id=r.session_id AND a.source_kind='personal-companion') AS h2h
      FROM agent_runs r WHERE id=$1`,
    [runId]
  );
  const run = result.rows[0];
  const denied = (reason: string) => ({
    ok: false as const,
    reason,
    message: '会话执行授权已失效，已停止继续派发。'
  });
  if (!run) return denied('run_missing');
  // Non-Session business runs keep their existing binding policy.
  if (!run.session_id) return { ok: true };
  if (run.h2h && (!run.binding || run.binding.agent || run.binding.graph || run.binding.tools.some(t => !h2hAllows(t.capability)))) return denied('h2h_task_requires_intent_suggestion');
  const principal = run.input.principal;
  const context = run.input.sessionContext;
  if (
    !principal ||
    principal.tenantId !== run.tenant_id ||
    principal.workspaceId !== run.workspace_id ||
    !context ||
    context.sessionId !== run.session_id ||
    !Number.isSafeInteger(context.sourceInputSeq) ||
    context.sourceInputSeq < 0
  )
    return denied('session_authorization_missing');
  const membership = await database.query(
    `SELECT 1 FROM sessions s JOIN session_memberships m
       ON m.session_id=s.id AND m.tenant_id=s.tenant_id
     WHERE s.id=$1 AND s.tenant_id=$2 AND s.lifecycle='open'
       AND NOT s.dispatch_paused AND s.stop_epoch=$3
       AND m.principal_type=$4 AND m.principal_id=$5 AND m.status='active'
       AND m.role IN ('owner','editor')
       AND (m.history_grant OR COALESCE(m.history_from_input_seq,s.next_input_seq)<=$6)`,
    [
      run.session_id,
      run.tenant_id,
      run.stop_epoch,
      principal.subject.kind === 'user' ? 'human' : 'service',
      principal.subject.id,
      context.sourceInputSeq
    ]
  );
  if (!membership.rowCount) return denied('session_authorization_revoked');
  if (run.run_role === 'child') {
    const delegation = await database.query(
      `SELECT 1 FROM session_delegations d WHERE d.session_id=$1 AND d.tenant_id=$2
       AND (d.child_run_id=$3 OR ($4='delegation:' || d.id AND d.child_run_id IS NULL))
       AND d.state IN ('pending','dispatched','waiting_question','awaiting_resolution')`,
      [run.session_id, run.tenant_id, runId, run.idempotency_key]
    );
    if (!delegation.rowCount) return denied('delegation_authorization_revoked');
  }
  return { ok: true };
}
