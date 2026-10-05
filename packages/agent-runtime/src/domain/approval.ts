import { createHash } from 'node:crypto';
import type { ToolApprovalMode } from '@keeco/contracts';
import type { ExecutionPrincipal } from '../execution/binding.js';
import type { CallRecord, RunRecord } from './state.js';

export interface CallApproval {
  requestDigest: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  /** The run's mode that asked; absent on approvals recorded before it was kept. */
  mode?: ToolApprovalMode;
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
  call: CallRecord
): boolean {
  return (
    call.kind === 'tool' &&
    (mode === 'always_ask' || (mode === 'on_demand' && call.sideEffect !== 'none'))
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
  return createHash('sha256')
    .update(
      canonical({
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
      })
    )
    .digest('hex');
}

/**
 * Why an otherwise approvable call needs no human decision. `session-owned`:
 * the call only changes state the session itself produced (a document the
 * agent created here, its plan, a question or surface for the user).
 */
export type ApprovalWaiver = 'session-owned';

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
  const mode = run.input.approvalMode;
  if (!mode || !requiresToolApproval(mode, call)) return null;
  const requestedAt = call.createdAt.toISOString();
  if (waiver)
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
    requestedAt,
    decidedAt: null,
    decidedBy: null,
    mode
  };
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
  if (
    run.status !== 'running' ||
    call.status !== 'intended' ||
    (run.budget.runDeadlineMs !== null &&
      input.now.getTime() - run.createdAt.getTime() > run.budget.runDeadlineMs)
  )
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
