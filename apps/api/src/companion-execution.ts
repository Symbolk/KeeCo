import { CompanionResidencyError } from '@keeco/h2h';
import { pgTransaction } from '@keeco/storage';
import type { Pool, PoolClient } from 'pg';

interface Destination {
  tenantId: string;
  sessionId: string;
  goalId: string;
  userId: string;
  worker: string;
}

/** The destination session can move only from this API, with no other work to transfer. */
export async function companionDestination(
  db: Pool | PoolClient,
  target: Destination
): Promise<'api' | 'worker'> {
  const { rows } = await db.query<{ worker: boolean; local: boolean; idle: boolean }>(
    `SELECT s.execution_scope=$4 AS worker, keeco_owns_execution(s.execution_scope) AS local,
       NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.session_id=s.id AND
         (r.status NOT IN ('succeeded','failed','canceled') OR r.barrier->>'active'='true'))
       AND NOT EXISTS (SELECT 1 FROM agent_attempts a JOIN agent_runs r ON r.id=a.run_id
         WHERE r.session_id=s.id AND a.status IN ('in-flight','external-unknown'))
       AND NOT EXISTS (SELECT 1 FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id
         WHERE r.session_id=s.id AND c.status IN ('intended','dispatched','unknown'))
       AND NOT EXISTS (SELECT 1 FROM agent_session_mappings a JOIN agent_runs r ON r.id=a.run_id
         WHERE r.session_id=s.id AND a.released_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM agent_call_correlations a JOIN agent_runs r ON r.id=a.run_id
         WHERE r.session_id=s.id AND (a.dispatch_state NOT IN ('completed','refused','superseded')
           OR (a.kind='tool' AND a.receipt->>'outcome'='cancelled')))
       AND NOT EXISTS (SELECT 1 FROM session_inputs i WHERE i.session_id=s.id AND
         (i.status IN ('queued','accepted','attached','blocked') OR
          (i.status IN ('runtime_received','applied') AND NOT EXISTS (
            SELECT 1 FROM agent_runs settled WHERE settled.session_id=s.id
            AND settled.id IN (i.claim->>'claimedByRun',i.claim->>'adoptedByRun')
            AND settled.status IN ('succeeded','failed','canceled'))))
         AND NOT EXISTS (SELECT 1 FROM companion_goal_migrations m JOIN session_submissions sub
           ON sub.tenant_id=m.tenant_id AND sub.actor_id=m.user_id AND sub.submission_token=m.context_token
           WHERE m.session_id=s.id AND m.tenant_id=s.tenant_id AND m.user_id=$5 AND i.kind='context' AND sub.input_id=i.id
             AND (m.goal_id=$3 OR (m.state='activating' AND m.worker_authority=$4))))
       AND NOT EXISTS (SELECT 1 FROM session_goals g WHERE g.session_id=s.id AND g.id<>$3
         AND g.status IN ('active','paused') AND NOT EXISTS (
           SELECT 1 FROM companion_goal_migrations sibling WHERE sibling.goal_id=g.id
             AND sibling.session_id=s.id AND sibling.tenant_id=s.tenant_id AND sibling.user_id=$5
             AND sibling.state='activating' AND sibling.worker_authority=$4
             AND g."authorization"->>'principalId'=sibling.user_id
             AND g."authorization"#>>'{companionPolicy,accountId}'=sibling.account_id))
       AND NOT EXISTS (SELECT 1 FROM session_delegations d WHERE d.session_id=s.id AND d.state IN ('pending','dispatched'))
       AND NOT session_has_blocking_question(s.id,s.tenant_id) AS idle
     FROM sessions s WHERE s.id=$1 AND s.tenant_id=$2 AND s.owner_type='human' AND s.owner_id=$5
       AND s.lifecycle='open' AND NOT s.dispatch_paused`,
    [target.sessionId, target.tenantId, target.goalId, target.worker, target.userId]
  );
  if (rows[0]?.worker) return 'worker';
  if (rows[0]?.local && rows[0].idle) return 'api';
  throw new CompanionResidencyError('companion_destination_busy');
}

/** Publish the receipt only in the transaction which assigns both execution owners. */
export async function activateCompanionDestination(
  pool: Pool,
  target: Destination & { digest: string; accountId: string; deviceId: string }
) {
  await pgTransaction(pool, async (db) => {
    const values = [target.goalId, target.sessionId, target.tenantId, target.worker];
    const receipt = await db.query(
      `SELECT m.state FROM companion_goal_migrations m
       WHERE m.goal_id=$1 AND m.session_id=$2 AND m.tenant_id=$3 AND m.worker_authority=$4
         AND m.digest=$5 AND m.account_id=$6 AND m.device_id=$7 AND m.user_id=$8
         AND m.state IN ('activating','active') FOR UPDATE`,
      [...values, target.digest, target.accountId, target.deviceId, target.userId]
    );
    if (!receipt.rowCount) throw new CompanionResidencyError('companion_goal_migration_conflict');
    if (receipt.rows[0].state === 'active') return;
    await db.query('SELECT id FROM sessions WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [
      target.sessionId,
      target.tenantId
    ]);
    const owner = await companionDestination(db, target);
    const goal = await db.query(
      `UPDATE session_goals g SET execution_scope=$4
       WHERE id=$1 AND session_id=$2 AND tenant_id=$3
         AND (keeco_owns_execution(execution_scope) OR execution_scope=$4)
         AND EXISTS (SELECT 1 FROM sessions s JOIN session_memberships member ON member.session_id=s.id
           WHERE s.id=g.session_id AND s.tenant_id=g.tenant_id AND s.stop_epoch=g.stop_epoch
             AND s.policy_revision=(g."authorization"->>'policyRevision')::bigint
             AND member.tenant_id=g.tenant_id AND member.principal_type='human' AND member.principal_id=$5
             AND member.status='active' AND member.role IN ('owner','editor'))
         AND "authorization"->>'principalId'=$5 AND "authorization"#>>'{companionPolicy,accountId}'=$6
       RETURNING id`,
      [...values, target.userId, target.accountId]
    );
    if (!goal.rowCount) throw new CompanionResidencyError('companion_goal_migration_conflict');
    if (owner === 'api')
      await db.query('UPDATE sessions SET execution_scope=$2 WHERE id=$1', [
        target.sessionId,
        target.worker
      ]);
    await db.query(
      "UPDATE companion_goal_migrations SET state='active',activated_at=COALESCE(activated_at,now()) WHERE goal_id=$1",
      [target.goalId]
    );
  });
}
