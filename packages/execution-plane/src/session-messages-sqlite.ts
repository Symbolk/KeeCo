import type { SqliteDatabase } from '@keeco/storage';
import type { RunStore } from '@keeco/agent-runtime';
import type {
  SessionMessageEvidenceSource,
  SessionMessageRunCandidate
} from './session-messages.js';

/** SQLite evidence for the shared message projector. It never copies model
 * replies into a second fact store or reads another session's runs. */
export class SqliteSessionMessageEvidenceSource implements SessionMessageEvidenceSource {
  constructor(
    private readonly database: Pick<SqliteDatabase, 'query'>,
    private readonly runs: Pick<RunStore, 'listCalls'>
  ) {}

  async boundRunIds(scope: { tenantId: string }, sessionId: string, runIds: readonly string[]) {
    if (!runIds.length) return [];
    const ids = [...new Set(runIds)];
    const result = await this.database.query(
      `SELECT id FROM agent_runs WHERE tenant_id=? AND session_id=? AND run_role<>'child' AND id IN (${ids.map(() => '?').join(',')})`,
      [scope.tenantId, sessionId, ...ids]
    );
    return result.rows.map((row) => String(row['id']));
  }

  async loadLegacyCalls(runId: string, callIds?: readonly string[]) {
    const calls = await this.runs.listCalls(runId);
    return callIds ? calls.filter((call) => callIds.includes(call.id)) : calls;
  }

  async loadLegacyCallsBatch(pairs: readonly { runId: string; callId: string }[]) {
    const grouped = new Map<string, string[]>();
    for (const pair of pairs)
      grouped.set(pair.runId, [...(grouped.get(pair.runId) ?? []), pair.callId]);
    return (
      await Promise.all(
        [...grouped].map(async ([runId, ids]) =>
          (await this.loadLegacyCalls(runId, ids)).map((call) => ({ ...call, runId }))
        )
      )
    ).flat();
  }

  async runsAwaitingProjection(
    scope: { tenantId: string },
    sessionId: string,
    afterId: string,
    limit: number
  ): Promise<SessionMessageRunCandidate[]> {
    const result = await this.database.query(
      `SELECT r.id, r.run_role, json_extract(r.input, '$.sessionContext.sourceInputSeq') AS source_input_seq,
        json_extract(r.input, '$.sessionContext.answeringInputSeq') AS answering_input_seq
       FROM agent_runs r WHERE r.tenant_id=? AND r.session_id=? AND r.id>? AND r.run_role<>'child'
       AND (EXISTS (SELECT 1 FROM agent_call_correlations c WHERE c.run_id=r.id
         AND (c.kind='model' OR (c.kind='tool'
           AND json_extract(c.intent, '$.executionPin.capability')='agent.finish'
           AND json_extract(c.receipt, '$.outcome')='succeeded'
           AND json_extract(c.receipt, '$.result.isError')=0
           AND json_extract(c.receipt, '$.result.concludesTurn')=1
           AND json_extract(c.receipt, '$.result.value.status') IN ('completed','blocked')
           AND COALESCE(json_extract(c.receipt, '$.result.value.summary'),'')<>''))
         AND c.dispatch_state='completed' AND c.provider_or_tool<>'bridge-settlement'
         AND NOT EXISTS (SELECT 1 FROM session_events e WHERE e.session_id=r.session_id
           AND e.source_kind='run' AND e.source_id=r.id
           AND e.source_event_id='message:' || r.id || ':' || c.call_id || ':receipt'))
         OR EXISTS (SELECT 1 FROM agent_calls c WHERE c.run_id=r.id AND c.kind='model'
           AND c.status IN ('succeeded','failed','canceled')
           AND NOT EXISTS (SELECT 1 FROM session_events e WHERE e.session_id=r.session_id
             AND e.source_kind='run' AND e.source_id=r.id
             AND e.source_event_id='message:' || r.id || ':' || c.id || ':receipt')))
       ORDER BY r.id LIMIT ?`,
      [scope.tenantId, sessionId, afterId, limit]
    );
    return result.rows.map((row) => ({
      runId: String(row['id']),
      runRole: String(row['run_role']),
      ...(typeof row['source_input_seq'] === 'number'
        ? { sourceInputSeq: row['source_input_seq'] }
        : {}),
      ...(typeof row['answering_input_seq'] === 'number'
        ? { answeringInputSeq: row['answering_input_seq'] }
        : {})
    }));
  }

  async terminalModelCalls(runId: string) {
    return (await this.runs.listCalls(runId)).filter(
      (call) => call.kind === 'model' && ['succeeded', 'failed', 'canceled'].includes(call.status)
    );
  }
}
