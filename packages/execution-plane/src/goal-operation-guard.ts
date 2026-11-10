import type { RunRecord } from '@keeco/agent-runtime';
import type { SqliteStatement } from '@keeco/storage';

/** Recheck the owner's decision in the very transaction which changes the calendar. */
export function goalOperationGuards(
  run: RunRecord,
  capability: string,
  argsDigest: string,
  callId: string
): SqliteStatement[] {
  const pin = run.binding?.goalOperation;
  if (!pin) return [];
  const context = run.input.sessionContext,
    principal = run.input.principal;
  if (
    !context?.answeringInputSeq ||
    !principal?.localOwnerAuthentication ||
    principal.subject.kind !== 'user' ||
    capability !== pin.capability ||
    pin.argumentsDigest !== argsDigest
  )
    throw new Error('goal_operation_not_authorized');
  const owner = principal.localOwnerAuthentication.ownerId;
  return [
    {
      sql: `SELECT g.id FROM session_goals g JOIN sessions s ON s.id=g.session_id AND s.tenant_id=g.tenant_id
      JOIN session_inputs i ON i.session_id=s.id AND i.tenant_id=g.tenant_id AND i.input_seq=?
      WHERE g.id=? AND g.session_id=? AND g.tenant_id=? AND g.status='active' AND s.lifecycle='open' AND s.dispatch_paused=0
        AND s.stop_epoch=g.stop_epoch AND s.owner_id=? AND s.owner_type='human'
        AND NOT EXISTS(SELECT 1 FROM session_memberships m WHERE m.session_id=s.id AND m.principal_type='human' AND m.principal_id<>s.owner_id AND m.status<>'removed')
        AND s.control_revision=json_extract(i.authority_ceiling,'$.goalContinuation.controlRevision')
        AND s.policy_revision=json_extract(i.authority_ceiling,'$.goalContinuation.policyRevision')
        AND i.actor_type='service' AND i.actor_id='goal-continuation'
        AND json_extract(i.authority_ceiling,'$.goalContinuation.goalId')=g.id
        AND json_extract(i.authority_ceiling,'$.goalContinuation.wake')=json_extract(g.authorization,'$.calendarDecision.wake')
        AND json_extract(g.authorization,'$.calendarDecision.phase') IN ('pending','admitted')
        AND json_extract(g.authorization,'$.calendarDecision.revision')=?
        AND json_extract(g.authorization,'$.localOwnerAuthentication.ownerId')=?
        AND json_extract(g.authorization,'$.principalId')=s.owner_id
        AND g.created_at + json_extract(g.quota,'$.maxElapsedMs') > unixepoch('subsec')*1000`,
      params: [
        context.answeringInputSeq,
        pin.goalId,
        context.sessionId,
        run.tenantId,
        principal.subject.id,
        pin.decisionRevision,
        owner
      ],
      expectRows: 1,
      beforeCommit: true
    },
    {
      sql: "SELECT call_id FROM agent_run_tool_approvals WHERE run_id=? AND call_id=? AND tool_name=? AND status='approved'",
      params: [run.id, callId, capability],
      expectRows: 1
    }
  ];
}
