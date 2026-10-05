import type { RunStore } from '@keeco/agent-runtime';
import type { SessionItemView } from '@keeco/contracts';
import {
  readLegacySessionModelMessage,
  readSessionModelMessage,
  sessionModelMessageItemId
} from '@keeco/execution-plane';
import type { RunLedgerPort } from '@keeco/harness';
import type {
  SessionAdmissionStore,
  SessionSurfaceStore,
  SessionTenantScope
} from '@keeco/session';

interface HydrationSources {
  runs: Pick<RunStore, 'getRun' | 'listCalls'>;
  ledger: Pick<RunLedgerPort, 'loadCorrelations'>;
  admission: Pick<SessionAdmissionStore, 'getInput'>;
  resources: Pick<SessionSurfaceStore, 'getSurface'>;
  runBelongsToSession: (runId: string, sessionId: string) => Promise<boolean>;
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
    const payload = (item.payload ?? {}) as Record<string, unknown>;
    if (item.kind === 'agent_message' && typeof payload['runId'] === 'string') {
      const run = await getRun(payload['runId']);
      if (
        !run ||
        run.tenantId !== scope.tenantId ||
        (run.input.sessionContext?.sessionId !== item.sessionId &&
          !(await belongs(run.id, item.sessionId)))
      )
        return item;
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
          ? readSessionModelMessage(call)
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
