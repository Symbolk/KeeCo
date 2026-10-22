import { type GenuiStore } from '@keeco/plugins/builtin/interactions';
import type { RunRecord, CallRecord } from '@keeco/agent-runtime';
import type { Pool } from 'pg';
import type { SessionItemView } from '@keeco/contracts';
import {
  readLegacySessionModelMessage,
  readSessionAssistantMessage,
  sessionModelMessageItemId
} from '@keeco/execution-plane';
import type { CallCorrelationRecord } from '@keeco/harness';
import type { SessionAdmissionStore, SessionTenantScope } from '@keeco/plugins/builtin/sessions';

type MessageRun = Pick<RunRecord, 'id' | 'tenantId' | 'output' | 'status' | 'failure'> & {
  input: { sessionContext?: { sessionId: string } };
  agentProfile?: { agentId: string; name: string } | null;
};
type LegacyMessageCall = Pick<CallRecord, 'id' | 'kind' | 'status' | 'result' | 'error'>;
type NativeMessageCall = Pick<
  CallCorrelationRecord,
  'callId' | 'kind' | 'dispatchState' | 'receipt' | 'intent'
>;

interface HydrationSources {
  runs: {
    getRun(id: string): Promise<MessageRun | null>;
    listCalls(id: string): Promise<readonly LegacyMessageCall[]>;
  };
  ledger: { loadCorrelations(id: string): Promise<readonly NativeMessageCall[]> };
  admission: Pick<SessionAdmissionStore, 'getInput'>;
  resources: Pick<GenuiStore, 'getSurface'>;
  runBelongsToSession: (runId: string, sessionId: string) => Promise<boolean>;
}

/** Read this page's receipts and the sealed agent's public name, never model
 * prompts or full bindings. Every batch is fenced by tenant and session. */
export async function hydratePgSessionItems(
  pool: Pool,
  scope: SessionTenantScope,
  items: SessionItemView[],
  sources: Pick<HydrationSources, 'admission' | 'resources'>
): Promise<SessionItemView[]> {
  const requested = items.flatMap((item) => {
    const payload = item.payload as Record<string, unknown> | null;
    return typeof payload?.['runId'] === 'string'
      ? [{ runId: payload['runId'], sessionId: item.sessionId, callId: payload['callId'] ?? null }]
      : [];
  });
  if (!requested.length)
    return hydrateSessionItems(scope, items, {
      ...sources,
      runs: { getRun: async () => null, listCalls: async () => [] },
      ledger: { loadCorrelations: async () => [] },
      runBelongsToSession: async () => false
    });
  const bound = `r.tenant_id=$1 AND EXISTS (
    SELECT 1 FROM jsonb_to_recordset($2::jsonb) q("runId" text, "sessionId" text, "callId" text)
    WHERE q."runId"=r.id AND (r.session_id=q."sessionId" OR r.input#>>'{sessionContext,sessionId}'=q."sessionId")`;
  const args = [scope.tenantId, JSON.stringify(requested)];
  const [runs, native, legacy] = await Promise.all([
    pool.query<MessageRun & { sessionId: string | null }>(
      `SELECT r.id, r.tenant_id AS "tenantId", r.session_id AS "sessionId", r.output, r.status, r.failure,
       CASE WHEN r.binding#>>'{agent,agentId}' IS NOT NULL THEN jsonb_build_object(
         'agentId', r.binding#>>'{agent,agentId}',
         'name', COALESCE(NULLIF(a.canonical_spec#>>'{metadata,name}', ''), '智能体')
       ) ELSE NULL END AS "agentProfile",
       jsonb_build_object('sessionContext', jsonb_build_object('sessionId', r.input#>>'{sessionContext,sessionId}')) AS input
       FROM agent_runs r LEFT JOIN agent_revisions a
         ON a.id=r.binding#>>'{agent,revisionId}' AND a.tenant_id=r.tenant_id
         AND a.agent_id=r.binding#>>'{agent,agentId}'
         AND a.revision_digest=r.binding#>>'{agent,revisionDigest}'
       WHERE ${bound})`,
      args
    ),
    pool.query<NativeMessageCall & { runId: string }>(
      `SELECT c.run_id AS "runId", c.call_id AS "callId", c.kind, c.dispatch_state AS "dispatchState", c.receipt,
        jsonb_build_object('executionPin', c.intent->'executionPin') AS intent
       FROM agent_call_correlations c JOIN agent_runs r ON r.id=c.run_id
       WHERE ${bound} AND q."callId"=c.call_id)`,
      args
    ),
    pool.query<LegacyMessageCall & { runId: string }>(
      `SELECT c.run_id AS "runId", c.id, c.kind, c.status, c.result, c.error
       FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id
       WHERE ${bound} AND q."callId"=c.id)`,
      args
    )
  ]);
  return hydrateSessionItems(scope, items, {
    ...sources,
    runs: {
      getRun: async (id) => runs.rows.find((run) => run.id === id) ?? null,
      listCalls: async (id) => legacy.rows.filter((call) => call.runId === id)
    },
    ledger: { loadCorrelations: async (id) => native.rows.filter((call) => call.runId === id) },
    runBelongsToSession: async (id, sessionId) =>
      runs.rows.some((run) => run.id === id && run.sessionId === sessionId)
  });
}

/** Cache promises only within one authorized read, never across users or refreshes. */
function memoizeRead<T>(read: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const pending = new Map<string, Promise<T>>();
  return (key) => {
    let value = pending.get(key);
    if (!value) {
      value = read(key);
      pending.set(key, value);
    }
    return value;
  };
}

export async function hydrateSessionItems(
  scope: SessionTenantScope,
  items: SessionItemView[],
  sources: HydrationSources
): Promise<SessionItemView[]> {
  const getRun = memoizeRead((id) => sources.runs.getRun(id));
  const getCalls = memoizeRead((id) => sources.ledger.loadCorrelations(id));
  const getLegacyCalls = memoizeRead((id) => sources.runs.listCalls(id));
  const getSurface = memoizeRead((id) => sources.resources.getSurface(scope, id));
  const bindings = new Map<string, Promise<boolean>>();
  const belongs = (runId: string, sessionId: string) => {
    const key = JSON.stringify([runId, sessionId]);
    let value = bindings.get(key);
    if (!value) {
      value = sources.runBelongsToSession(runId, sessionId);
      bindings.set(key, value);
    }
    return value;
  };
  const hydrate = async (item: SessionItemView): Promise<SessionItemView> => {
    let payload = (item.payload ?? {}) as Record<string, unknown>;
    let run: MessageRun | null = null;
    if (typeof payload['runId'] === 'string') {
      const candidate = await getRun(payload['runId']);
      if (
        candidate &&
        candidate.tenantId === scope.tenantId &&
        (candidate.input.sessionContext?.sessionId === item.sessionId ||
          (await belongs(candidate.id, item.sessionId)))
      ) {
        run = candidate;
        payload = { ...payload, agentProfile: run.agentProfile ?? null };
        // Older terminal runs can retain an unexecuted approval intent. It
        // cannot be approved or dispatched; repair the read projection without
        // rewriting the historical approval decision or executing its effect.
        if (
          item.kind === 'call' &&
          ['succeeded', 'failed', 'canceled'].includes(run.status) &&
          payload['status'] === 'intended'
        ) {
          payload = { ...payload, status: 'canceled' };
        }
        item = { ...item, payload };
      }
    }
    if (item.kind === 'agent_message' && typeof payload['runId'] === 'string') {
      if (!run) return item;
      // External presentation has its own durable owner and is not a model-call receipt.
      if (payload['lastEventType'] === 'external.message.updated') return item;
      if (typeof payload['callId'] === 'string') {
        const callId = payload['callId'];
        const exactItem = item.itemId === sessionModelMessageItemId(run.id, callId);
        const call = exactItem
          ? (await getCalls(run.id)).find((candidate) => candidate.callId === callId)
          : undefined;
        // Modern receipts are authoritative; legacy rows are a fallback, not
        // another query for every message of the same run.
        const legacy =
          !call && exactItem
            ? (await getLegacyCalls(run.id)).find((candidate) => candidate.id === callId)
            : undefined;
        const message = call
          ? readSessionAssistantMessage(call)
          : legacy
            ? readLegacySessionModelMessage(legacy)
            : null;
        return {
          ...item,
          payload: {
            ...payload,
            text: message?.text ?? '',
            reasoning: message?.reasoning ?? '',
            status: message?.status ?? 'unknown',
            failure: message?.failure ?? null
          }
        };
      }
      if (payload['historical'] === true) return item;
      return {
        ...item,
        payload: { ...payload, text: run.output, status: run.status, failure: run.failure }
      };
    }
    if (item.kind === 'user_message' && item.itemId.startsWith('input:')) {
      const input = await sources.admission.getInput(scope, item.sessionId, item.itemId.slice(6));
      if (!input) return item;
      const content = input.content as { text?: string } | string | null;
      return {
        ...item,
        payload: {
          ...payload,
          ...(input.actorType === 'service' && input.actorId === 'goal-continuation'
            ? { origin: 'goal-continuation' }
            : {}),
          text: typeof content === 'string' ? content : (content?.text ?? ''),
          attachmentVersionIds: input.attachmentVersionIds,
          status: input.status
        }
      };
    }
    if (item.kind === 'surface' && typeof payload['surfaceId'] === 'string') {
      const surface = await getSurface(payload['surfaceId']);
      if (surface?.sessionId === item.sessionId)
        return { ...item, payload: { ...payload, surface } };
    }
    return item;
  };

  // A 200-item page must not enqueue hundreds of database operations at once.
  // Two workers leave room in the shared pool for auth, streams and dispatch.
  const result = new Array<SessionItemView>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(2, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        result[index] = await hydrate(items[index]!);
      }
    })
  );
  return result;
}
