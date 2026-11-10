import { commitSessionTransaction } from '../commit-policy-pg.js';
import type { Pool } from 'pg';
import { SessionError } from '../domain.js';
import {
  assertRecoveryVersion,
  planConversationRecovery,
  recoveryCommandKey,
  type ConversationRecovery,
  type RecoverConversationCommand,
  type RecoveryReceipt
} from './model.js';

/** One transaction, sharing the admission session-row fence. No file/tool effects. */
export async function recoverConversationPg(
  pool: Pool,
  command: RecoverConversationCommand
): Promise<RecoveryReceipt> {
  const client = await pool.connect();
  const args = [command.sessionId, command.tenantId];
  try {
    await client.query('BEGIN');
    const {
      rows: [row]
    } = await client.query('SELECT * FROM sessions WHERE id=$1 AND tenant_id=$2 FOR UPDATE', args);
    if (!row) throw new SessionError('session_not_found', '会话不存在。');
    const {
      rows: [member]
    } = await client.query(
      `SELECT * FROM session_memberships WHERE session_id=$1 AND tenant_id=$2
       AND principal_type='human' AND principal_id=$3 AND status='active'`,
      [...args, command.actorId]
    );
    if (
      member?.role !== 'owner' ||
      !member.history_grant ||
      Number(member.history_from_input_seq ?? 0) > 1
    )
      throw new SessionError(
        'permission_denied',
        '只有拥有完整历史权限的会话所有者可以回到检查点。'
      );
    const {
      rows: [saved]
    } = await client.query(
      "SELECT payload->'recovery' AS state FROM session_events WHERE session_id=$1 AND type='session.conversation_restored' ORDER BY seq DESC LIMIT 1",
      [command.sessionId]
    );
    const recovery = (saved?.state ?? { version: 1, ranges: [] }) as ConversationRecovery;
    if (recovery.latest?.commandKey === recoveryCommandKey(command)) {
      if (Number(row.next_input_seq) - 1 !== recovery.latest.throughInputSeq)
        throw new SessionError('revision_conflict', '检查点之后已有新输入，请刷新查看当前对话。');
      await commitSessionTransaction(pool, client);
      return recovery.latest;
    }
    const session = {
      lifecycle: row.lifecycle,
      revision: Number(row.revision),
      controlRevision: Number(row.control_revision),
      policyRevision: Number(row.policy_revision),
      nextEventSeq: Number(row.next_event_seq),
      nextInputSeq: Number(row.next_input_seq),
      conversationRecovery: recovery
    };
    assertRecoveryVersion(session, command);
    const busy = await client.query(
      `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM agent_runs WHERE session_id=$1 AND tenant_id=$2 AND status IN ('pending','running','canceling'))
      OR EXISTS (SELECT 1 FROM session_inputs i WHERE session_id=$1 AND tenant_id=$2 AND (
        status IN ('accepted','queued','attached','blocked','steer_pending') OR
        (status IN ('runtime_received','applied') AND NOT EXISTS (SELECT 1 FROM agent_runs r
          WHERE r.id=COALESCE(i.claim->>'claimedByRun',i.target_run_id) AND r.session_id=i.session_id
          AND r.status IN ('succeeded','failed','canceled')))))
      OR EXISTS (SELECT 1 FROM session_goals WHERE session_id=$1 AND tenant_id=$2 AND status IN ('active','paused'))
      OR EXISTS (SELECT 1 FROM session_delegations WHERE session_id=$1 AND tenant_id=$2 AND state NOT IN ('settled','failed','canceled'))
      OR EXISTS (SELECT 1 FROM session_questions WHERE session_id=$1 AND tenant_id=$2 AND (status='asked' OR answer_effects_pending))`,
      args
    );
    if (busy.rowCount)
      throw new SessionError(
        'recovery_busy',
        '请先停止正在执行的任务，并处理排队输入、待回应问题或长期目标，再回到检查点。'
      );
    const {
      rows: [input]
    } = await client.query(
      `SELECT i.*, (SELECT min(e.seq) FROM session_events e WHERE e.session_id=i.session_id
        AND e.item_id='input:' || i.id AND e.type IN ('input.accepted','input.queued')) AS first_seq
       FROM session_inputs i WHERE session_id=$1 AND tenant_id=$2 AND input_seq=$3`,
      [...args, command.inputSeq]
    );
    if (
      !input ||
      input.first_seq === null ||
      input.actor_type !== 'human' ||
      !['advance', 'queue'].includes(input.kind)
    )
      throw new SessionError('invalid_request', '只能回到已提交的普通消息检查点。');
    const next = planConversationRecovery(
      session,
      command,
      {
        content: input.content,
        attachmentVersionIds: input.attachment_version_ids ?? [],
        authorityCeiling: input.authority_ceiling
      },
      Number(input.first_seq)
    );
    const receipt = next.latest!;
    await client.query(
      `UPDATE sessions SET
      revision=revision+1,control_revision=control_revision+1,policy_revision=policy_revision+1,
      stop_epoch=stop_epoch+1,main_run_id=NULL,dispatch_paused=false,next_event_seq=next_event_seq+1,updated_at=now()
      WHERE id=$1 AND tenant_id=$2`,
      args
    );
    await client.query(
      `INSERT INTO session_events
      (session_id,seq,event_id,schema_version,source_kind,source_id,source_event_id,actor_type,actor_id,type,audience,payload,occurred_at)
      VALUES ($1,$2,$3,1,'session-recovery',$3,$3,'human',$4,'session.conversation_restored','owner',$5::jsonb,now())`,
      [
        command.sessionId,
        session.nextEventSeq,
        receipt.id,
        command.actorId,
        JSON.stringify({
          recoveryId: receipt.id,
          inputSeq: command.inputSeq,
          mode: 'conversation-only',
          recovery: next
        })
      ]
    );
    await commitSessionTransaction(pool, client);
    return receipt;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
