import type { CallCorrelationRecord } from '@keeco/harness';
import type { SessionStore } from '@keeco/session';
import type { Pool } from 'pg';
import type { CallRecord } from '@keeco/agent-runtime';

/** Shared read/recovery adapter for HTTP and worker composition. */
export class PgSessionModelMessages {
  constructor(
    private readonly pool: Pool,
    private readonly ledger: Pick<import('@keeco/harness').RunLedgerPort, 'loadCorrelations'>,
    private readonly store: SessionStore
  ) {}

  async getMessage(
    tenantId: string,
    sessionId: string,
    runId: string,
    callId: string
  ): Promise<string | null> {
    const bound = await this.pool.query(
      "SELECT 1 FROM agent_runs WHERE id=$1 AND tenant_id=$2 AND session_id=$3 AND run_role<>'child'",
      [runId, tenantId, sessionId]
    );
    if (!bound.rowCount) return null;
    const call = (await this.ledger.loadCorrelations(runId)).find(
      (value) => value.callId === callId
    );
    const legacy = call
      ? null
      : (
          await this.pool.query<Pick<CallRecord, 'kind' | 'status' | 'result' | 'error'>>(
            'SELECT kind, status, result, error FROM agent_calls WHERE run_id=$1 AND id=$2',
            [runId, callId]
          )
        ).rows[0];
    const message = call
      ? readSessionModelMessage(call)
      : legacy
        ? readLegacySessionModelMessage(legacy)
        : null;
    return message?.status === 'succeeded' ? message.text : null;
  }

  async getCall(
    tenantId: string,
    sessionId: string,
    runId: string,
    callId: string
  ): Promise<unknown | null> {
    const bound = await this.pool.query(
      "SELECT 1 FROM agent_runs WHERE id=$1 AND tenant_id=$2 AND session_id=$3 AND run_role<>'child'",
      [runId, tenantId, sessionId]
    );
    if (!bound.rowCount) return null;
    const call = (await this.ledger.loadCorrelations(runId)).find(
      (value) => value.callId === callId
    );
    if (!call) {
      // The inline Session driver still commits to agent_calls. As with
      // getMessage, read that owner only when no fenced correlation exists.
      const legacy = (
        await this.pool.query<
          Pick<CallRecord, 'kind' | 'status' | 'result' | 'error' | 'capabilityId' | 'updatedAt'>
        >(
          `SELECT kind, status, result, error, capability_id AS "capabilityId",
           updated_at AS "updatedAt" FROM agent_calls WHERE run_id=$1 AND id=$2`,
          [runId, callId]
        )
      ).rows[0];
      if (
        !legacy ||
        legacy.kind !== 'tool' ||
        !['succeeded', 'failed', 'canceled'].includes(legacy.status)
      )
        return null;
      return {
        callId,
        runId,
        tool: legacy.capabilityId,
        outcome: legacy.status === 'canceled' ? 'cancelled' : legacy.status,
        result: legacy.result,
        reason: legacy.error?.message ?? null,
        receiptRecordedAt: legacy.updatedAt.toISOString()
      };
    }
    if (call.kind !== 'tool' || call.dispatchState !== 'completed' || !call.receipt) return null;
    return {
      callId,
      runId,
      tool: call.providerOrTool,
      outcome: call.receipt.outcome,
      result: call.receipt.result,
      reason: call.receipt.reason ?? null,
      receiptRecordedAt: call.receiptRecordedAt
    };
  }

  async reconcile(scope: { tenantId: string }, sessionId: string): Promise<void> {
    let afterId = '';
    for (;;) {
      const page = await this.pool.query<{
        id: string;
        run_role: string;
        input: import('@keeco/agent-runtime').RunRecord['input'];
      }>(
        `SELECT r.id, r.run_role, r.input FROM agent_runs r
         WHERE r.tenant_id=$1 AND r.session_id=$2 AND r.id>$3 AND r.run_role<>'child'
         AND (EXISTS (SELECT 1 FROM agent_call_correlations c WHERE c.run_id=r.id AND c.kind='model'
           AND c.dispatch_state='completed'
           AND (COALESCE(c.receipt->'result'->>'text','')<>'' OR COALESCE(c.receipt->'result'->>'reasoning','')<>'' OR EXISTS (
             SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.receipt->'blocks')='array'
               THEN c.receipt->'blocks' ELSE '[]'::jsonb END) b
             WHERE b->>'type' IN ('text','reasoning') AND COALESCE(b->>'text','')<>''))
           AND NOT EXISTS (SELECT 1 FROM session_events e WHERE e.session_id=r.session_id
             AND e.source_kind='run' AND e.source_id=r.id
             AND e.source_event_id='message:' || r.id || ':' || c.call_id || ':receipt'))
         OR EXISTS (SELECT 1 FROM agent_calls c WHERE c.run_id=r.id AND c.kind='model'
           AND c.status IN ('succeeded','failed','canceled')
           AND (COALESCE(c.result->>'content','')<>'' OR COALESCE(c.result->>'reasoning','')<>'')
           AND NOT EXISTS (SELECT 1 FROM session_events e WHERE e.session_id=r.session_id
             AND e.source_kind='run' AND e.source_id=r.id
             AND e.source_event_id='message:' || r.id || ':' || c.id || ':receipt')))
         ORDER BY r.id LIMIT 100`,
        [scope.tenantId, sessionId, afterId]
      );
      for (const run of page.rows) {
        const correlations = await this.ledger.loadCorrelations(run.id);
        for (const call of correlations)
          await projectSessionModelMessage(
            this.store,
            scope,
            sessionId,
            {
              runId: run.id,
              runRole: run.run_role,
              ...(run.input.sessionContext?.sourceInputSeq !== undefined
                ? { sourceInputSeq: run.input.sessionContext.sourceInputSeq }
                : {})
            },
            call
          );
        const legacy = await this.pool.query<LegacyMessageCall>(
          `SELECT id, kind, status, result, error, created_at AS "createdAt", updated_at AS "updatedAt"
           FROM agent_calls WHERE run_id=$1 AND kind='model' AND status IN ('succeeded','failed','canceled')
           ORDER BY created_at, id`,
          [run.id]
        );
        for (const call of legacy.rows) {
          if (correlations.some((correlation) => correlation.callId === call.id)) continue;
          await projectLegacySessionModelMessage(
            this.store,
            scope,
            sessionId,
            {
              runId: run.id,
              runRole: run.run_role,
              ...(run.input.sessionContext?.sourceInputSeq !== undefined
                ? { sourceInputSeq: run.input.sessionContext.sourceInputSeq }
                : {})
            },
            call
          );
        }
      }
      if (page.rows.length < 100) break;
      afterId = page.rows[page.rows.length - 1]!.id;
    }
  }
}

/** A model dispatch owns its reply. Run settlement never replaces it with
 * the last reply of a different dispatch in the same execution. */
export const sessionModelMessageItemId = (runId: string, callId: string): string =>
  `message:${runId}:${callId}`;

/** The ledger loop and the Harness bridge expose the same message identity. */
export function readLegacySessionModelMessage(
  call: Pick<CallRecord, 'kind' | 'status' | 'result' | 'error'>
): ReturnType<typeof readSessionModelMessage> {
  if (call.kind !== 'model' || !['succeeded', 'failed', 'canceled'].includes(call.status))
    return null;
  return {
    text: typeof call.result?.content === 'string' ? call.result.content : '',
    ...(typeof call.result?.reasoning === 'string' ? { reasoning: call.result.reasoning } : {}),
    status:
      call.status === 'canceled'
        ? 'cancelled'
        : call.status === 'succeeded'
          ? 'succeeded'
          : 'failed',
    failure: call.error ? { message: call.error.message } : null
  };
}

type LegacyMessageCall = Pick<
  CallRecord,
  'id' | 'kind' | 'status' | 'result' | 'error' | 'createdAt' | 'updatedAt'
>;

export async function projectLegacySessionModelMessage(
  store: SessionStore,
  scope: { tenantId: string },
  sessionId: string,
  run: { runId: string; runRole: string; sourceInputSeq?: number },
  call: LegacyMessageCall
): Promise<void> {
  const message = readLegacySessionModelMessage(call);
  if ((!message?.text && !message?.reasoning) || run.runRole === 'child') return;
  const itemId = sessionModelMessageItemId(run.runId, call.id);
  const eventId = `${itemId}:receipt`;
  await store.appendEvents(scope, sessionId, [
    {
      eventId,
      type:
        message.status === 'succeeded' ? 'agent.message.committed' : 'agent.message.interrupted',
      source: { kind: 'run', id: run.runId, eventId },
      cause: { runId: run.runId, callId: call.id },
      actor: { type: 'agent', id: run.runId },
      itemId,
      payload: {
        runId: run.runId,
        callId: call.id,
        sourceInputSeq: run.sourceInputSeq ?? null,
        timelineAt: call.createdAt.toISOString(),
        status: message.status,
        interrupted: message.status !== 'succeeded',
        outputLength: message.text.length
      },
      occurredAt: call.updatedAt
    }
  ]);
}

export function readSessionModelMessage(call: Pick<CallCorrelationRecord, 'kind' | 'dispatchState' | 'receipt'>): {
  text: string;
  reasoning?: string;
  status: 'succeeded' | 'failed' | 'cancelled';
  failure: { message: string } | null;
} | null {
  if (
    call.kind !== 'model' ||
    call.dispatchState !== 'completed' ||
    !call.receipt ||
    call.receipt.outcome === 'external-unknown'
  )
    return null;
  const result = call.receipt.result as { text?: unknown; reasoning?: unknown } | undefined;
  const reasoning = Array.isArray(call.receipt.blocks)
    ? call.receipt.blocks
        .flatMap((block) => (block?.type === 'reasoning' ? [block.text] : []))
        .join('')
    : typeof result?.reasoning === 'string'
      ? result.reasoning
      : '';
  const text = Array.isArray(call.receipt.blocks)
    ? call.receipt.blocks
        .flatMap((block) =>
          block?.type === 'text' && typeof block.text === 'string' ? [block.text] : []
        )
        .join('')
    : typeof result?.text === 'string'
      ? result.text
      : '';
  return {
    text,
    ...(reasoning ? { reasoning } : {}),
    status: call.receipt.outcome,
    failure: call.receipt.reason ? { message: call.receipt.reason } : null
  };
}

/** Rebuildable projection from an existing, fenced dispatch receipt. No text
 * is duplicated in the event log; authorized reads hydrate from that receipt.
 * The dispatch's original start time keeps replies and tools in causal order
 * even when a worker projects several completed calls in one recovery pass. */
export async function projectSessionModelMessage(
  store: SessionStore,
  scope: { tenantId: string },
  sessionId: string,
  run: { runId: string; runRole: string; sourceInputSeq?: number },
  call: CallCorrelationRecord
): Promise<void> {
  const message = readSessionModelMessage(call);
  if ((!message?.text && !message?.reasoning) || !call.receiptRecordedAt || run.runRole === 'child')
    return;
  const itemId = sessionModelMessageItemId(run.runId, call.callId);
  const eventId = `${itemId}:receipt`;
  await store.appendEvents(scope, sessionId, [
    {
      eventId,
      type:
        message.status === 'succeeded' ? 'agent.message.committed' : 'agent.message.interrupted',
      source: { kind: 'run', id: run.runId, eventId },
      cause: { runId: run.runId, callId: call.callId },
      actor: { type: 'agent', id: run.runId },
      itemId,
      payload: {
        runId: run.runId,
        callId: call.callId,
        attemptId: call.attemptId,
        sourceInputSeq: run.sourceInputSeq ?? null,
        timelineAt: call.intentRecordedAt ?? call.receiptRecordedAt,
        status: message.status,
        interrupted: message.status !== 'succeeded',
        outputLength: message.text.length
      },
      occurredAt: new Date(call.receiptRecordedAt)
    }
  ]);
}
