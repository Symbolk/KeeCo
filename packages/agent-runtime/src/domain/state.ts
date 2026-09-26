import type { CallApproval } from './approval.js';
import type { RunContextReference } from '../context.js';
import type { RunBudget, RunStatus, SideEffect, ToolApprovalMode } from '@keeco/contracts';
import type { ExecutionBinding } from '../execution/binding.js';
import type { AcceptedRunHistory } from '../execution/history.js';
import type { ExecutionPrincipal } from '../execution/binding.js';

/**
 * Pure state-machine rules for Run / Task / Call / Attempt / barrier / budget.
 * No I/O, no clock, no platform branches; persistence and dispatch live elsewhere.
 */

export type RunFailureCode =
  | 'budget_exhausted'
  | 'unknown_side_effect'
  | 'model_unavailable'
  | 'internal_error'
  /** E01 H1: the run's accepted history could not be loaded/revalidated — never degraded to empty history. */
  | 'history_unavailable';

export interface RunRecord {
  id: string;
  tenantId: string;
  workspaceId: string;
  idempotencyKey: string;
  /** Digest of the accepted request body; equal key with a different digest is a conflict. */
  idempotencyDigest: string;
  /**
   * Immutable execution binding persisted atomically with the run (E01). Null
   * on rows created before the binding contract: active null-binding runs are
   * refused auto-resumption in authenticated mode (quarantined, still
   * readable); terminal null-binding runs stay readable forever.
   */
  binding: ExecutionBinding | null;
  /** Null on historical rows; new PostgreSQL submissions seal the admission head. */
  composition?: { publicationId: string | null; generation: number } | null;
  authority: string;
  status: RunStatus;
  input: {
    context?: RunContextReference;
    approvalMode?: ToolApprovalMode;
    prompt: string;
    tools: string[];
    /**
     * E01 H1: the principal that submitted this run, persisted so history
     * ownership can be revalidated at every read. Pre-H1 rows and
     * trusted-local runs carry null — a null owner proves nothing (fail
     * closed for history references pointing at them).
     */
    principal?: ExecutionPrincipal | null;
    /**
     * E01 H1: the server-validated prior-run references accepted with this
     * submission (part of the idempotency digest). Pre-H1 rows lack it —
     * reads treat that as empty history, compatibly.
     */
    history?: AcceptedRunHistory | null;
  };
  output: string | null;
  failure: { code: RunFailureCode; message: string } | null;
  budget: RunBudget;
  usage: { callsCreated: number; attemptsCreated: number };
  leaseGeneration: number;
  barrier: { active: boolean; reason: string | null; targetCheckpointId: string | null };
  driverState: unknown;
  /** Optimistic concurrency for driver steps; only the holder of a version may write. */
  driverVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export type TaskStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'canceled' | 'rewound';

export interface TaskRecord {
  id: string;
  runId: string;
  status: TaskStatus;
  checkpointId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CallKind = 'model' | 'tool';
export type CallStatus =
  'intended' | 'dispatched' | 'succeeded' | 'failed' | 'canceled' | 'unknown';

export interface CallRecord {
  approval?: CallApproval | null;
  id: string;
  runId: string;
  taskId: string;
  kind: CallKind;
  status: CallStatus;
  capabilityId: string;
  capabilityVersion: string;
  input: Record<string, unknown>;
  idempotencyKey: string;
  generation: number;
  attemptCount: number;
  sideEffect: SideEffect;
  deadlineAt: Date | null;
  result: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

export type AttemptStatus =
  | 'in-flight'
  | 'succeeded'
  | 'failed'
  | 'timed-out'
  | 'canceled'
  | 'stale'
  /** E01 R: no terminal evidence after the send — the attempt stays a fact, never a fabricated failure. */
  | 'external-unknown';

export interface AttemptRecord {
  id: string;
  callId: string;
  runId: string;
  generation: number;
  targetId: string;
  status: AttemptStatus;
  leaseExpiresAt: Date;
  dispatchedAt: Date;
  settledAt: Date | null;
  receipt: unknown | null;
}

export interface CheckpointRecord {
  id: string;
  runId: string;
  generation: number;
  state: unknown;
  reason: string;
  createdAt: Date;
}

const RUN_TRANSITIONS: Record<RunStatus, RunStatus[]> = {
  pending: ['running', 'canceling', 'canceled'],
  running: ['canceling', 'succeeded', 'failed'],
  canceling: ['canceled', 'failed'],
  succeeded: [],
  failed: [],
  canceled: []
};

export function canTransitionRun(from: RunStatus, to: RunStatus): boolean {
  return RUN_TRANSITIONS[from].includes(to);
}

export function isTerminalRun(status: RunStatus): boolean {
  return RUN_TRANSITIONS[status].length === 0;
}

/** Rewind restores a non-terminal run to running from a checkpoint; terminal runs need retry semantics instead. */
export function canRewind(status: RunStatus, barrierActive: boolean): boolean {
  return !isTerminalRun(status) && !barrierActive;
}

export interface BudgetCheck {
  ok: boolean;
  reason?: 'calls' | 'attempts' | 'deadline';
}

export function checkCallBudget(run: RunRecord, now: Date): BudgetCheck {
  if (run.usage.callsCreated >= run.budget.maxCalls) return { ok: false, reason: 'calls' };
  if (now.getTime() - run.createdAt.getTime() > run.budget.runDeadlineMs)
    return { ok: false, reason: 'deadline' };
  return { ok: true };
}

export function checkAttemptBudget(run: RunRecord, call: CallRecord, now: Date): BudgetCheck {
  const graph = call.input.graphRequest;
  const nodeLimit =
    graph &&
    typeof graph === 'object' &&
    !Array.isArray(graph) &&
    (graph as Record<string, unknown>).version === 'keeco-graph-driver/v1'
      ? (graph as Record<string, unknown>).maxAttempts
      : undefined;
  const maximum =
    typeof nodeLimit === 'number' &&
    Number.isInteger(nodeLimit) &&
    nodeLimit >= 1 &&
    nodeLimit <= 100
      ? Math.min(nodeLimit, run.budget.maxAttemptsPerCall)
      : run.budget.maxAttemptsPerCall;
  if (call.attemptCount >= maximum) return { ok: false, reason: 'attempts' };
  if (now.getTime() - run.createdAt.getTime() > run.budget.runDeadlineMs)
    return { ok: false, reason: 'deadline' };
  return { ok: true };
}

/**
 * Receipt application rule (F2 from the collaboration constraints):
 * a receipt from the current lease generation settles the call; a receipt from an
 * older generation is archived on its attempt but never advances active state.
 */
export function receiptAdvances(
  attempt: Pick<AttemptRecord, 'generation' | 'status'>,
  currentGeneration: number
): boolean {
  return attempt.generation === currentGeneration && attempt.status === 'in-flight';
}

export function receiptAttemptStatus(
  outcome: 'succeeded' | 'failed' | 'timed-out' | 'canceled' | 'external-unknown'
): AttemptStatus {
  return outcome;
}

/**
 * Retry decision after a failed/timed-out attempt. Side-effect classification decides:
 * unknown external effects are never blindly retried on a different attempt.
 */
export function retryDecision(
  sideEffect: SideEffect,
  effectCompleted: boolean | undefined
): 'retry' | 'unknown' | 'fail' {
  if (sideEffect === 'none') return 'retry';
  if (sideEffect === 'idempotent') return 'retry';
  // external-unknown: only a definitive executor statement ("completed: false", nothing happened) allows a retry
  if (effectCompleted === false) return 'retry';
  if (effectCompleted === true) return 'fail';
  return 'unknown';
}

/**
 * Crash/lease recovery classification for a dispatched call with an in-flight attempt.
 */
export function recoveryDecision(
  sideEffect: SideEffect,
  leaseExpired: boolean,
  runDeadlineExceeded: boolean
): 'await' | 'retry' | 'unknown' | 'fail-run' {
  if (!leaseExpired) return 'await';
  if (runDeadlineExceeded) return sideEffect === 'none' ? 'fail-run' : 'unknown';
  return retryDecision(sideEffect, undefined) === 'unknown' ? 'unknown' : 'retry';
}
