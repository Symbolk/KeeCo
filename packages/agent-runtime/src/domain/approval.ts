// Portability seam (phase 5b): hashing routes through the shared facility
// port (Node default installed by the barrel; portable hosts install their
// own) so this module stays Node-builtin-free.
import { requireDefaultAgentRuntimeHash } from '../platform-facilities.js';
import type { ToolApprovalMode } from '@keeco/contracts';
import type { ExecutionPrincipal } from '../execution/binding.js';
import type { CallRecord, RunRecord } from './state.js';
import { runDeadlineExceeded } from './state.js';

export function effectiveApprovalMode(
  run: Pick<RunRecord, 'input' | 'approvalPolicy'>
): ToolApprovalMode | undefined {
  return run.approvalPolicy?.mode ?? run.input.approvalMode;
}

export interface ApprovalModeChange {
  runId: string;
  mode: ToolApprovalMode;
  expectedRevision: number;
  principal: ExecutionPrincipal;
  now: Date;
}
export type ApprovalModeChangeResult =
  | { outcome: 'changed' | 'duplicate'; mode: ToolApprovalMode; revision: number }
  | { outcome: 'rejected'; reason: 'not-found' | 'stale' | 'conflict' };

export function checkApprovalModeChange(
  run: RunRecord | null,
  input: ApprovalModeChange
): ApprovalModeChangeResult {
  const owner = run?.input.principal;
  if (
    !run ||
    input.principal.subject.kind !== 'user' ||
    owner?.subject.kind !== 'user' ||
    owner.subject.id !== input.principal.subject.id ||
    run.tenantId !== input.principal.tenantId ||
    run.workspaceId !== input.principal.workspaceId
  )
    return { outcome: 'rejected', reason: 'not-found' };
  if (
    !['pending', 'running'].includes(run.status) ||
    run.barrier.active ||
    runDeadlineExceeded(run, input.now)
  )
    return { outcome: 'rejected', reason: 'stale' };
  const revision = run.approvalPolicy?.revision ?? 0;
  const mode = effectiveApprovalMode(run) ?? 'on_demand';
  if (input.expectedRevision !== revision) {
    return input.expectedRevision + 1 === revision && mode === input.mode
      ? { outcome: 'duplicate', mode, revision }
      : { outcome: 'rejected', reason: 'conflict' };
  }
  return { outcome: 'changed', mode: input.mode, revision: revision + 1 };
}

export const MODE_CHANGE_APPROVER = 'policy:mode-change:';

/** Only unstarted policy approvals change. Rejections and human decisions survive. */
export function reconcileCallApproval(run: RunRecord, call: CallRecord, now: Date): boolean {
  if (
    call.kind !== 'tool' ||
    call.status !== 'intended' ||
    call.generation !== run.leaseGeneration ||
    call.approval?.status === 'rejected'
  )
    return false;
  const mode = effectiveApprovalMode(run) ?? 'on_demand';
  if (!requiresToolApproval(mode, call)) {
    if (call.approval?.status !== 'pending') return false;
    call.approval = {
      ...call.approval,
      status: 'approved',
      mode,
      decidedAt: now.toISOString(),
      decidedBy: MODE_CHANGE_APPROVER + run.approvalPolicy!.updatedBy
    };
    return true;
  }
  if (!call.approval || call.approval.decidedBy?.startsWith(MODE_CHANGE_APPROVER)) {
    call.approval = createCallApproval(run, call);
    return true;
  }
  if (call.approval.status === 'pending' && call.approval.mode !== mode) {
    call.approval = { ...call.approval, mode };
    return true;
  }
  return false;
}

export interface CallApproval {
  requestDigest: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  /** The run's mode that asked; absent on approvals recorded before it was kept. */
  mode?: ToolApprovalMode;
  /** Explicit capability delegation cannot be waived by a session mode. */
  requiresAuthorization?: boolean;
  reason?: 'delegation-required' | 'operation-confirmation' | 'mandatory-confirmation';
}

export interface ApprovalDecisionInput {
  runId: string;
  callId: string;
  requestDigest: string;
  decision: 'approved' | 'rejected';
  principal: ExecutionPrincipal;
  now: Date;
}

export type ApprovalDecisionResult =
  | { outcome: 'decided' | 'duplicate'; approval: CallApproval }
  | { outcome: 'rejected'; reason: 'not-found' | 'stale' | 'conflict' };

/** Effectful and unknown operations require approval under on-demand. A
 * retry-safe write is still a write: idempotence never waives approval. */
export function requiresToolApproval(
  mode: ToolApprovalMode | undefined,
  call: Pick<CallRecord, 'kind' | 'sideEffect'> & Partial<Pick<CallRecord, 'approval'>>
): boolean {
  return (
    call.kind === 'tool' &&
    (call.approval?.requiresAuthorization === true ||
      mode === 'always_ask' ||
      (mode === 'on_demand' && call.sideEffect !== 'none'))
  );
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function approvalDigest(run: RunRecord, call: CallRecord): string {
  const text = canonical({
    runId: run.id,
    tenantId: run.tenantId,
    workspaceId: run.workspaceId,
    subject: run.input.principal?.subject ?? null,
    binding: run.binding?.closureDigest ?? null,
    mode: run.input.approvalMode,
    callId: call.id,
    generation: call.generation,
    capabilityId: call.capabilityId,
    capabilityVersion: call.capabilityVersion,
    sideEffect: call.sideEffect,
    input: call.input
  });
  return requireDefaultAgentRuntimeHash().sha256Hex(text);
}

/**
 * Why an otherwise approvable call needs no human decision. `session-owned`:
 * the call only changes state the session itself produced (a document the
 * agent created here, its plan, a question or surface for the user).
 */
// Legacy port name retained; authorization-required is a mandatory ask, never a waiver.
export type ApprovalWaiver =
  | 'session-owned'
  | 'persistent-grant'
  | 'authorization-required'
  | 'authorization-denied'
  | 'confirmation-required';

export const APPROVAL_POLICY_PREFIX = 'policy:';

/** Decides a waiver before the call is recorded; failures must resolve to null. */
export interface ToolApprovalPolicy {
  waiver(input: {
    runId: string;
    tenantId: string;
    mode: ToolApprovalMode;
    capabilityId: string;
    arguments: Record<string, unknown>;
  }): Promise<ApprovalWaiver | null>;
}

/**
 * A waived call is recorded as approved by policy rather than skipped, so the
 * dispatch-time digest check and the timeline keep one shape.
 */
export function createCallApproval(
  run: RunRecord,
  call: CallRecord,
  waiver?: ApprovalWaiver | null
): CallApproval | null {
  const mode = effectiveApprovalMode(run) ?? 'on_demand';
  const required = waiver === 'authorization-required' || waiver === 'confirmation-required';
  const requestedAt = call.createdAt.toISOString();
  if (waiver === 'authorization-denied')
    return {
      requestDigest: approvalDigest(run, call),
      status: 'rejected',
      requestedAt,
      decidedAt: requestedAt,
      decidedBy: 'policy:authorization-denied',
      mode
    };
  // Persist capability authorization even for reads, so dispatch rechecks revocation.
  if (!required && waiver !== 'persistent-grant' && (!mode || !requiresToolApproval(mode, call)))
    return null;
  if (waiver && !required)
    return {
      requestDigest: approvalDigest(run, call),
      status: 'approved',
      requestedAt,
      decidedAt: requestedAt,
      decidedBy: `${APPROVAL_POLICY_PREFIX}${waiver}`,
      mode
    };
  return {
    requestDigest: approvalDigest(run, call),
    status: 'pending',
    ...(required ? { requiresAuthorization: true } : {}),
    reason:
      waiver === 'confirmation-required'
        ? 'mandatory-confirmation'
        : waiver === 'authorization-required'
          ? 'delegation-required'
          : 'operation-confirmation',
    requestedAt,
    decidedAt: null,
    decidedBy: null,
    mode
  };
}

/** Recheck the live host policy; a mode change alone is never a delegation proof. */
export function reconcilePendingCallApproval(
  run: RunRecord,
  call: CallRecord,
  waiver: ApprovalWaiver | null,
  now: Date
): boolean {
  if (
    call.approval?.status !== 'pending' ||
    call.kind !== 'tool' ||
    call.status !== 'intended' ||
    call.generation !== run.leaseGeneration ||
    run.status !== 'running' ||
    run.barrier.active ||
    runDeadlineExceeded(run, now)
  )
    return false;
  const next = createCallApproval(run, { ...call, approval: null }, waiver);
  if (next?.status === 'pending') return false;
  call.approval = {
    ...call.approval,
    status: next?.status ?? 'approved',
    mode: effectiveApprovalMode(run) ?? 'on_demand',
    decidedAt: now.toISOString(),
    decidedBy:
      next?.decidedBy ?? `${APPROVAL_POLICY_PREFIX}recheck:${run.approvalPolicy?.revision ?? 0}`
  };
  return true;
}

/** Called with the run locked. Ownership precedes all state disclosure. */
export function decideCallApproval(
  run: RunRecord | null,
  call: CallRecord | null,
  input: ApprovalDecisionInput
): ApprovalDecisionResult {
  const owner = run?.input.principal;
  if (
    !run ||
    !call ||
    call.runId !== run.id ||
    !call.approval ||
    input.principal.subject.kind !== 'user' ||
    owner?.subject.kind !== 'user' ||
    input.principal.subject.id !== owner.subject.id ||
    input.principal.tenantId !== run.tenantId ||
    input.principal.workspaceId !== run.workspaceId
  ) {
    return { outcome: 'rejected', reason: 'not-found' };
  }
  if (
    run.barrier.active ||
    call.generation !== run.leaseGeneration ||
    approvalDigest(run, call) !== call.approval.requestDigest
  ) {
    return { outcome: 'rejected', reason: 'stale' };
  }
  if (input.requestDigest !== call.approval.requestDigest)
    return { outcome: 'rejected', reason: 'conflict' };
  if (call.approval.status !== 'pending') {
    return call.approval.status === input.decision
      ? { outcome: 'duplicate', approval: call.approval }
      : { outcome: 'rejected', reason: 'conflict' };
  }
  if (run.status !== 'running' || call.status !== 'intended' || runDeadlineExceeded(run, input.now))
    return { outcome: 'rejected', reason: 'stale' };
  return {
    outcome: 'decided',
    approval: {
      ...call.approval,
      status: input.decision,
      decidedAt: input.now.toISOString(),
      decidedBy: input.principal.subject.id
    }
  };
}
