import type { CallRecord, RunEventRow, RunRecord, RunStore } from '@keeco/agent-runtime';
import {
  GRAPH_DRIVER_VERSION,
  graphNodeRequestKey,
  type GraphNodeTransition,
  type GraphPathSegment,
  type GraphPlan
} from '@keeco/agent-runtime/graph';

/** Read a fixed journal head, including transitions after the first page.
 * A live run cannot keep this observation chasing an ever-moving tail. */
export async function workflowRunEvents(
  store: Pick<RunStore, 'listEvents'>,
  runId: string
): Promise<RunEventRow[]> {
  const first = await store.listEvents(runId, 0, 500);
  const events = [...first.events];
  let cursor = first.cursor;
  while (cursor < first.head) {
    const page = await store.listEvents(runId, cursor, 500);
    if (page.cursor <= cursor || !page.events.length) break;
    events.push(...page.events.filter((event) => event.eventSeq <= first.head));
    cursor = page.cursor;
  }
  return events;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function pathOf(value: unknown): GraphPathSegment[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const path: GraphPathSegment[] = [];
  for (const valuePart of value) {
    const part = object(valuePart);
    if (
      !part ||
      typeof part.nodeId !== 'string' ||
      typeof part.key !== 'string' ||
      (part.kind !== 'branch' && part.kind !== 'iteration')
    )
      return undefined;
    path.push({ nodeId: part.nodeId, kind: part.kind, key: part.key });
  }
  return path;
}

export interface WorkflowNodeRunFact {
  i18n?: import('@keeco/contracts').AssetI18n | undefined;
  id: string;
  nodeId: string;
  nodeKind: string;
  displayName?: import('@keeco/contracts').AssetText;
  pathId: string;
  status: string;
  attemptNumber: number;
  startedAt?: string;
  completedAt?: string;
  failureCode?: string;
  version: number;
}

/** The sealed plan supplies names/kinds only, never evidence of a visit. */
export function workflowNodeRuns(
  run: RunRecord,
  calls: readonly CallRecord[],
  events: readonly RunEventRow[],
  plan: GraphPlan | null
): WorkflowNodeRunFact[] {
  const nodes = new Map(plan?.nodes.map(({ node }) => [node.id, node]) ?? []);
  const facts = new Map<string, WorkflowNodeRunFact>();
  for (const event of events) {
    const payload = event.payload;
    if (
      event.runId !== run.id ||
      !['graph.transition', 'run.succeeded', 'run.failed'].includes(event.type) ||
      payload.driver !== GRAPH_DRIVER_VERSION ||
      !plan ||
      payload.planDigest !== plan.digest ||
      !Number.isSafeInteger(payload.generation) ||
      Number(payload.generation) < 1 ||
      Number(payload.generation) > run.leaseGeneration ||
      !Array.isArray(payload.nodeTransitions)
    )
      continue;
    const generation = Number(payload.generation);
    for (const raw of payload.nodeTransitions) {
      const transition = object(raw);
      if (!transition) continue;
      const node = nodes.get(String(transition.nodeId));
      const path = pathOf(transition.path);
      const attempt = Number(transition.attempt);
      if (
        !node ||
        !path ||
        path.some((part) => !nodes.has(part.nodeId)) ||
        !Number.isSafeInteger(attempt) ||
        attempt < 1 ||
        !['running', 'succeeded', 'failed', 'unknown'].includes(String(transition.status))
      )
        continue;
      const key = graphNodeRequestKey({
        runId: run.id,
        generation,
        planDigest: plan.digest,
        nodeId: node.id,
        path,
        attempt
      });
      if (transition.key !== key) continue;
      const status = transition.status as GraphNodeTransition['status'];
      const fact: WorkflowNodeRunFact = facts.get(key) ?? {
        id: key,
        nodeId: node.id,
        nodeKind: node.kind,
        ...(node.displayName ? { displayName: node.displayName } : {}),
        ...(node.i18n ? { i18n: node.i18n } : {}),
        pathId: path.map((part) => part.key).join('/'),
        attemptNumber: attempt,
        version: generation,
        status
      };
      fact.status =
        status === 'succeeded' &&
        Array.isArray(transition.ports) &&
        transition.ports.includes('timeout')
          ? 'timed_out'
          : status;
      if (status === 'running') fact.startedAt ??= event.occurredAt.toISOString();
      else fact.completedAt = event.occurredAt.toISOString();
      if (typeof transition.failureCode === 'string') fact.failureCode = transition.failureCode;
      facts.set(key, fact);
    }
  }
  // Old executions have call receipts but no reducer journal. Keep those
  // real calls; do not backfill Start/Join/End from today's plan.
  for (const call of calls) {
    const envelope = object(call.input.graphRequest);
    if (call.runId !== run.id || !envelope || typeof envelope.nodeId !== 'string') continue;
    const recorded = facts.get(call.idempotencyKey);
    if (recorded) {
      // A lost provider response remains unresolved while the interaction
      // waits for reconciliation. It is neither still executing nor failed.
      if (recorded.status === 'running' && call.status === 'unknown') {
        recorded.status = 'unknown';
        if (call.error) recorded.failureCode = call.error.code;
      }
      continue;
    }
    const node = nodes.get(envelope.nodeId);
    const status =
      call.status === 'canceled'
        ? 'cancelled'
        : call.status === 'intended' || call.status === 'dispatched'
          ? 'running'
          : call.status;
    facts.set(call.idempotencyKey, {
      id: call.id,
      nodeId: envelope.nodeId,
      nodeKind: node?.kind ?? '',
      ...(node?.displayName ? { displayName: node.displayName } : {}),
      ...(node?.i18n ? { i18n: node.i18n } : {}),
      pathId: (pathOf(envelope.path) ?? []).map((part) => part.key).join('/'),
      status,
      attemptNumber: Number(envelope.attempt ?? 1),
      startedAt: call.createdAt.toISOString(),
      ...(status !== 'running' ? { completedAt: call.updatedAt.toISOString() } : {}),
      ...(call.error ? { failureCode: call.error.code } : {}),
      version: call.generation
    });
  }
  for (const fact of facts.values()) {
    if (
      fact.status === 'running' &&
      (fact.version < run.leaseGeneration ||
        ['succeeded', 'failed', 'canceled'].includes(run.status))
    )
      // The run/epoch stopped; no node completion was received. Do not
      // invent a node outcome or completion timestamp from the run's end.
      fact.status = 'interrupted';
  }
  return [...facts.values()];
}
