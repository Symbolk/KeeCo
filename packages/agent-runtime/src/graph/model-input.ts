// Portability seams (phase 5b): the Node defaults live in the barrel; a
// portable host installs its own hash/deep-equal before first use.
import { requireDefaultAgentRuntimeHash } from '../platform-facilities.js';
import { requireDefaultAgentRuntimeDeepEqual } from '../platform-facilities.js';
import type { RunRecord, CallRecord } from '../domain/state.js';
import { GRAPH_DRIVER_VERSION, type GraphDriverState } from './driver-state.js';
import { stableJSON } from './snapshot.js';
import { graphSequenceCallKey } from './request-key.js';

/** Only facts belonging to this pending node; unrelated branch transitions do not invalidate it. */
export function graphModelFence(state: GraphDriverState, key: string): string | null {
  const matches = state.pending.filter((node) => node.key === key);
  if (state.version !== GRAPH_DRIVER_VERSION || state.status !== 'running' || matches.length !== 1)
    return null;
  return `sha256:${requireDefaultAgentRuntimeHash().sha256Hex(
    stableJSON({
      version: 'graph-model-fence-v1',
      runId: state.runId,
      generation: state.generation,
      planDigest: state.planDigest,
      pending: matches[0],
      // Accepted supplements enter model input only after the tool boundary.
      // Merely queueing one must not invalidate an already prepared turn.
      steers: (state.steers ?? []).filter(
        (entry) => entry.requestKey === key && entry.ready !== false
      )
    })
  )}`;
}

export function graphModelInputCurrent(run: RunRecord, call: CallRecord): boolean {
  const state = run.driverState as GraphDriverState | null;
  const ref = call.input.graphRequest as
    | {
        version?: string;
        key?: string;
        planDigest?: string;
        attempt?: number;
        nodeId?: string;
        path?: unknown;
        sequence?: number;
      }
    | undefined;
  if (
    !state ||
    state.version !== GRAPH_DRIVER_VERSION ||
    !Array.isArray(state.pending) ||
    state.runId !== run.id ||
    state.generation !== run.leaseGeneration ||
    !ref ||
    ref.version !== GRAPH_DRIVER_VERSION ||
    typeof ref.key !== 'string' ||
    ref.planDigest !== state.planDigest
  )
    return false;
  const pending = state.pending.find((node) => node.key === ref.key);
  if (
    !pending ||
    pending.attempt !== ref.attempt ||
    pending.token.nodeId !== ref.nodeId ||
    !requireDefaultAgentRuntimeDeepEqual().deepStrictEqual(pending.token.path, ref.path)
  )
    return false;
  const expectedKey =
    ref.sequence === undefined
      ? ref.key
      : Number.isSafeInteger(ref.sequence) && ref.sequence >= 0 && ref.sequence <= 100000
        ? graphSequenceCallKey(ref.key, ref.sequence)
        : null;
  return (
    expectedKey === call.idempotencyKey &&
    typeof call.input.graphContextFence === 'string' &&
    graphModelFence(state, ref.key) === call.input.graphContextFence
  );
}
