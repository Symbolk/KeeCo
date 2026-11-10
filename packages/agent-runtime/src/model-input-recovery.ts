// Portability seam (phase 5b): the Node default lives in the barrel; a
// portable host (the mobile trusted bundle) installs its own deep-equal
// before first use, so this module stays Node-builtin-free.
import { requireDefaultAgentRuntimeDeepEqual } from './platform-facilities.js';
import { assertContextPackInput, type ContextPackManifest } from './context-pack.js';
import type { AttemptRecord, CallRecord, RunRecord } from './domain/state.js';
import { runDeadlineExceeded } from './domain/state.js';
import type { ModelGenerateRequest } from './execution/model.js';
import { GRAPH_DRIVER_VERSION } from './graph/driver-state.js';
import { graphModelInputCurrent } from './graph/model-input.js';

interface ModelDispatchProof {
  version: 'model-dispatch-v1';
  started: boolean;
  revisions: number;
  deadlineAt?: string;
  attemptId?: string;
  previousInputs?: Record<string, unknown>[];
}

function dispatchProof(input: Record<string, unknown>): ModelDispatchProof | null {
  const value = input.modelDispatch as Partial<ModelDispatchProof> | null | undefined;
  if (
    !value ||
    value.version !== 'model-dispatch-v1' ||
    typeof value.started !== 'boolean' ||
    !Number.isSafeInteger(value.revisions) ||
    value.revisions! < 0 ||
    value.revisions! > 2 ||
    (value.revisions! > 0 && !Array.isArray(value.previousInputs)) ||
    (value.attemptId !== undefined && (typeof value.attemptId !== 'string' || !value.attemptId)) ||
    (value.deadlineAt !== undefined &&
      (!Number.isFinite(Date.parse(value.deadlineAt)) ||
        new Date(value.deadlineAt).toISOString() !== value.deadlineAt)) ||
    (value.previousInputs !== undefined &&
      (!Array.isArray(value.previousInputs) || value.previousInputs.length !== value.revisions))
  )
    return null;
  return value as ModelDispatchProof;
}

/** Written with a new intent only by hosts that implement the executor-entry fence. */
export function initializeModelInput(input: Record<string, unknown>): Record<string, unknown> {
  const pack = (input.context as { pack?: ContextPackManifest } | undefined)?.pack;
  return pack?.references?.references.length
    ? { ...input, modelDispatch: { version: 'model-dispatch-v1', started: false, revisions: 0 } }
    : input;
}

/** Each budget-authorized claim seals its deadline. Refreshes within that
 * attempt never grant another window; a new attempt remains recovery's decision. */
export function claimModelInput(
  call: Pick<CallRecord, 'input' | 'deadlineAt' | 'kind'>,
  now: Date,
  attemptId: string
): Record<string, unknown> {
  const proof = dispatchProof(call.input);
  if (call.kind !== 'model' || !proof || proof.attemptId === attemptId) return call.input;
  return {
    ...call.input,
    modelDispatch: {
      ...proof,
      attemptId,
      deadlineAt: (call.deadlineAt ?? new Date(now.getTime() + 60000)).toISOString()
    }
  };
}

export function modelInputDeadlineMs(
  call: Pick<CallRecord, 'input' | 'deadlineAt'>,
  now: Date
): number {
  const proof = dispatchProof(call.input);
  const deadline = proof?.deadlineAt ? Date.parse(proof.deadlineAt) : call.deadlineAt?.getTime();
  return deadline === undefined ? 60000 : deadline - now.getTime();
}

/** Absence is only safe on the first attempt in this process. Versioned false
 * is durable evidence across reclaim; malformed/unknown records grant nothing. */
export function canReassembleModelInput(call: Pick<CallRecord, 'input' | 'attemptCount'>): boolean {
  if (call.input.modelDispatch === undefined) return call.attemptCount === 1;
  const proof = dispatchProof(call.input);
  return Boolean(
    proof && !proof.started && proof.revisions < 2 && proof.deadlineAt && proof.attemptId
  );
}

/** Host-owned, atomic transition before handing a model command to its executor. */
export interface ModelInputTransition {
  attemptId: string;
  generation: number;
  driverVersion: number;
  expectedInput: Record<string, unknown>;
  action: { kind: 'begin' } | { kind: 'replace'; sourceId: string; input: Record<string, unknown> };
  now: Date;
}

export function modelInputTransition(
  run: RunRecord,
  call: CallRecord,
  attempt: AttemptRecord,
  input: ModelInputTransition
): { input: Record<string, unknown>; event: Record<string, unknown> } | null {
  if (
    run.status !== 'running' ||
    runDeadlineExceeded(run, input.now) ||
    run.barrier.active ||
    ((run.driverState as { version?: string } | null)?.version === GRAPH_DRIVER_VERSION
      ? !graphModelInputCurrent(run, call)
      : run.driverVersion !== input.driverVersion) ||
    run.leaseGeneration !== input.generation ||
    call.generation !== input.generation ||
    attempt.generation !== input.generation ||
    attempt.status !== 'in-flight' ||
    attempt.id !== input.attemptId ||
    attempt.callId !== call.id ||
    attempt.runId !== run.id ||
    call.runId !== run.id ||
    call.kind !== 'model' ||
    call.capabilityId !== 'model.generate' ||
    call.status !== 'dispatched' ||
    attempt.leaseExpiresAt.getTime() <= input.now.getTime() ||
    (call.deadlineAt !== null && call.deadlineAt.getTime() <= input.now.getTime()) ||
    modelInputDeadlineMs(call, input.now) <= 0 ||
    !requireDefaultAgentRuntimeDeepEqual().deepStrictEqual(call.input, input.expectedInput)
  )
    return null;
  const state = dispatchProof(call.input);
  if (call.input.modelDispatch !== undefined && !state) return null;
  if (state && state.attemptId !== attempt.id) return null;
  const revisions = state?.revisions ?? 0;
  if (!Number.isSafeInteger(revisions) || revisions < 0) return null;
  if (input.action.kind === 'begin')
    return {
      input: {
        ...call.input,
        modelDispatch: { ...state, version: 'model-dispatch-v1', started: true, revisions }
      },
      event: { attemptId: attempt.id, callId: call.id, revisions }
    };
  const action = input.action;
  const next = structuredClone(action.input);
  const pack = (next.context as { pack?: ContextPackManifest } | undefined)?.pack;
  const oldPack = (call.input.context as { pack?: ContextPackManifest } | undefined)?.pack;
  const metadata = (value: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(value).filter(
        ([key]) =>
          !['transcript', 'tools', 'instructions', 'round', 'context', 'modelDispatch'].includes(
            key
          )
      )
    );
  if (
    !canReassembleModelInput(call) ||
    revisions >= 2 ||
    !pack ||
    !oldPack ||
    !requireDefaultAgentRuntimeDeepEqual().deepStrictEqual(
      pack.references?.request,
      oldPack.references?.request
    ) ||
    !oldPack.references?.references.some((r) => r.id === action.sourceId) ||
    !requireDefaultAgentRuntimeDeepEqual().deepStrictEqual(next.tools, call.input.tools) ||
    next.round !== call.input.round ||
    next.modelDispatch !== undefined ||
    !requireDefaultAgentRuntimeDeepEqual().deepStrictEqual(metadata(next), metadata(call.input))
  )
    return null;
  assertContextPackInput(next as unknown as ModelGenerateRequest, pack);
  const { modelDispatch: _dispatch, ...previousInput } = call.input;
  return {
    input: {
      ...next,
      modelDispatch: {
        version: 'model-dispatch-v1',
        attemptId: attempt.id,
        started: false,
        revisions: revisions + 1,
        deadlineAt:
          state?.deadlineAt ??
          (call.deadlineAt ?? new Date(attempt.dispatchedAt.getTime() + 60000)).toISOString(),
        previousInputs: [...(state?.previousInputs ?? []), previousInput]
      }
    },
    event: {
      attemptId: attempt.id,
      callId: call.id,
      sourceId: input.action.sourceId,
      revision: revisions + 1,
      previousInputDigest: oldPack.inputDigest,
      inputDigest: pack.inputDigest
    }
  };
}
