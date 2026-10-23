/**
 * Desktop-lite conversation recovery — the SQLite twin of
 * `recoverConversationPg`. Same one-shot batch under the session fence: the
 * revision/control/policy/stop-epoch bump and the `session.conversation_restored`
 * event commit together, so a lost insert cannot leave the counters advanced
 * without the recovery record (or the reverse).
 *
 * Busy detection reads A04-owned tables (`agent_runs`, `session_delegations`)
 * and the delegation-owned `session_questions` table read-only, guarded by
 * `sqlite_master` probes: recovery is a safety gate, never a run writer, and a
 * missing table means "that domain has no live work here", not permission to
 * proceed on an invented fact.
 */

import { requireDefaultSessionsHash } from '../platform-hash.js';
import { SessionError } from '../domain.js';
import {
  assertRecoveryVersion,
  planConversationRecovery,
  recoveryCommandKey,
  type ConversationRecovery,
  type RecoverConversationCommand,
  type RecoveryReceipt
} from './model.js';
import type { SessionSqlStatement, SessionSqlValue, SessionSqliteDatabase } from '../sqlite.js';

const num = (value: SessionSqlValue | undefined): number => Number(value ?? 0);
const text = (value: SessionSqlValue | undefined): string => String(value ?? '');

async function tableExists(database: SessionSqliteDatabase, name: string): Promise<boolean> {
  return (
    (await database.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [name])).rows
      .length > 0
  );
}

/** Deterministic id so a retried command reuses the receipt it already wrote. */
function receiptIdFor(commandKey: string): string {
  const hex = requireDefaultSessionsHash().sha256Hex(`recovery:${commandKey}`);
  // UUID-shaped v4 from a deterministic digest; `@keeco/ids` ids are minted by
  // the trusted owner, and this value is derived from the same command.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function recoverConversationSqlite(
  database: SessionSqliteDatabase,
  command: RecoverConversationCommand
): Promise<RecoveryReceipt> {
  return database.coordinate(`session:${command.tenantId}:${command.sessionId}`, async () => {
    const args = [command.sessionId, command.tenantId];
    const row = (await database.query('SELECT * FROM sessions WHERE id=? AND tenant_id=?', args))
      .rows[0];
    if (!row) throw new SessionError('session_not_found', '会话不存在。');
    const member = (
      await database.query(
        `SELECT * FROM session_memberships WHERE session_id=? AND tenant_id=?
         AND principal_type='human' AND principal_id=? AND status='active'`,
        [...args, command.actorId]
      )
    ).rows[0];
    if (
      text(member?.['role']) !== 'owner' ||
      num(member?.['history_grant']) !== 1 ||
      Number(member?.['history_from_input_seq'] ?? 0) > 1
    )
      throw new SessionError(
        'permission_denied',
        '只有拥有完整历史权限的会话所有者可以回到检查点。'
      );

    const saved = (
      await database.query(
        `SELECT payload FROM session_events WHERE session_id=?
          AND type='session.conversation_restored' ORDER BY seq DESC LIMIT 1`,
        [command.sessionId]
      )
    ).rows[0];
    const recovery = (
      saved?.['payload']
        ? ((JSON.parse(text(saved['payload'])) as { recovery?: ConversationRecovery }).recovery ?? {
            version: 1,
            ranges: []
          })
        : { version: 1, ranges: [] }
    ) as ConversationRecovery;
    const commandKey = recoveryCommandKey(command);
    if (recovery.latest?.commandKey === commandKey) {
      // The retry is only safe while the conversation has not moved on.
      if (num(row['next_input_seq']) - 1 !== recovery.latest.throughInputSeq)
        throw new SessionError('revision_conflict', '检查点之后已有新输入，请刷新查看当前对话。');
      return recovery.latest;
    }

    const session = {
      lifecycle: text(row['lifecycle']) as 'open' | 'archived' | 'tombstoned',
      revision: num(row['revision']),
      controlRevision: num(row['control_revision']),
      policyRevision: num(row['policy_revision']),
      nextEventSeq: num(row['next_event_seq']),
      nextInputSeq: num(row['next_input_seq']),
      conversationRecovery: recovery
    } as unknown as Parameters<typeof assertRecoveryVersion>[0];
    assertRecoveryVersion(session, command);

    const hasRuns = await tableExists(database, 'agent_runs');
    const hasDelegations = await tableExists(database, 'session_delegations');
    const hasQuestions = await tableExists(database, 'session_questions');
    const busyPredicates: string[] = [];
    if (hasRuns) {
      busyPredicates.push(
        `EXISTS (SELECT 1 FROM agent_runs WHERE session_id=? AND tenant_id=?
           AND status IN ('pending','running','canceling'))`,
        `EXISTS (SELECT 1 FROM session_inputs i WHERE i.session_id=? AND i.tenant_id=? AND (
           status IN ('accepted','queued','attached','blocked','steer_pending') OR
           (status IN ('runtime_received','applied') AND NOT EXISTS (SELECT 1 FROM agent_runs r
             WHERE r.id=COALESCE(json_extract(i.claim,'$.claimedByRun'),i.target_run_id)
               AND r.session_id=i.session_id AND r.status IN ('succeeded','failed','canceled')))))`
      );
    } else {
      // A run ledger that does not exist here cannot have live work; what is
      // still checkable is the input queue itself.
      busyPredicates.push(
        `EXISTS (SELECT 1 FROM session_inputs i WHERE i.session_id=? AND i.tenant_id=?
           AND status IN ('accepted','queued','attached','blocked','steer_pending','runtime_received','applied'))`
      );
    }
    busyPredicates.push(
      `EXISTS (SELECT 1 FROM session_goals WHERE session_id=? AND tenant_id=?
         AND status IN ('active','paused'))`
    );
    if (hasDelegations)
      busyPredicates.push(
        `EXISTS (SELECT 1 FROM session_delegations WHERE session_id=? AND tenant_id=?
           AND state NOT IN ('settled','failed','canceled'))`
      );
    if (hasQuestions)
      busyPredicates.push(
        `EXISTS (SELECT 1 FROM session_questions WHERE session_id=? AND tenant_id=?
           AND (status='asked' OR answer_effects_pending=1))`
      );
    const busy = (
      await database.query(
        `SELECT 1 AS busy WHERE ${busyPredicates.join(' OR ')}`,
        busyPredicates.flatMap(() => args)
      )
    ).rows[0];
    if (busy)
      throw new SessionError(
        'recovery_busy',
        '请先停止正在执行的任务，并处理排队输入、待回应问题或长期目标，再回到检查点。'
      );

    const input = (
      await database.query(
        `SELECT i.*, (SELECT min(e.seq) FROM session_events e WHERE e.session_id=i.session_id
           AND e.item_id='input:' || i.id AND e.type IN ('input.accepted','input.queued')) AS first_seq
         FROM session_inputs i WHERE session_id=? AND tenant_id=? AND input_seq=?`,
        [...args, command.inputSeq]
      )
    ).rows[0];
    if (
      !input ||
      input['first_seq'] === null ||
      text(input['actor_type']) !== 'human' ||
      !['advance', 'queue'].includes(text(input['kind']))
    )
      throw new SessionError('invalid_request', '只能回到已提交的普通消息检查点。');

    const next = planConversationRecovery(
      session,
      command,
      {
        content: input['content'] ? JSON.parse(text(input['content'])) : null,
        attachmentVersionIds: input['attachment_version_ids']
          ? (JSON.parse(text(input['attachment_version_ids'])) as string[])
          : [],
        authorityCeiling: input['authority_ceiling']
          ? JSON.parse(text(input['authority_ceiling']))
          : null
      },
      num(input['first_seq'])
    );
    const receipt: RecoveryReceipt = { ...next.latest!, id: receiptIdFor(commandKey) };
    const now = Date.now();
    const statements: SessionSqlStatement[] = [
      {
        sql: `UPDATE sessions SET
          revision=revision+1,control_revision=control_revision+1,policy_revision=policy_revision+1,
          stop_epoch=stop_epoch+1,main_run_id=NULL,dispatch_paused=0,next_event_seq=next_event_seq+1,updated_at=?
          WHERE id=? AND tenant_id=? AND next_event_seq=?`,
        params: [now, command.sessionId, command.tenantId, session.nextEventSeq],
        expectRows: 1
      },
      {
        sql: `INSERT INTO session_events
          (session_id,seq,event_id,schema_version,source_kind,source_id,source_event_id,actor_type,actor_id,type,audience,payload,occurred_at)
          VALUES (?,?,?,1,'session-recovery',?,?,'human',?,'session.conversation_restored','owner',?,?)`,
        params: [
          command.sessionId,
          session.nextEventSeq,
          receipt.id,
          receipt.id,
          receipt.id,
          command.actorId,
          JSON.stringify({
            recoveryId: receipt.id,
            inputSeq: command.inputSeq,
            mode: 'conversation-only',
            recovery: next
          }),
          now
        ]
      }
    ];
    await database.transaction(statements);
    return receipt;
  });
}
