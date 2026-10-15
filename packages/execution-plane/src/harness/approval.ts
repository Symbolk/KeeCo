import type { Pool } from 'pg';
import { PgRunStore, requiresToolApproval, effectiveApprovalMode } from '@keeco/agent-runtime';
import type { RunStore, ToolApprovalPolicy } from '@keeco/agent-runtime';
import type { PreToolDecision } from '@keeco/harness/runtime/tools';
import { createPgSessionApprovalPolicy } from '../session-approval-policy.js';

export type RunToolApprovalPolicy = (input: {
  runId: string;
  tenantId: string;
  capabilityId?: string;
  arguments: Record<string, unknown>;
  sideEffect: 'none' | 'idempotent' | 'external-unknown';
  signal: AbortSignal;
}) => Promise<PreToolDecision>;

/** Read the persisted Run policy, never an unacknowledged UI choice or model arguments.
 * Every process (including recovery) resolves policy through this same port. */
export function createRunToolApprovalPolicy(
  store: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>,
  waivers: ToolApprovalPolicy
): RunToolApprovalPolicy {
  return async (input) => {
    input.signal.throwIfAborted();
    const run = await store.getRun(input.runId);
    if (!run || run.tenantId !== input.tenantId || run.status !== 'running' || run.barrier.active)
      return { kind: 'deny', reason: 'approval_run_unavailable' };
    if (run.input.sessionContext && !(await store.revalidateSessionRun?.(run.id))?.ok)
      return { kind: 'deny', reason: 'session_authorization_revoked' };
    const mode = effectiveApprovalMode(run) ?? 'on_demand';
    if (!['always_ask', 'on_demand', 'full_access'].includes(mode))
      return { kind: 'deny', reason: 'approval_mode_invalid' };
    if (!requiresToolApproval(mode, { kind: 'tool', sideEffect: input.sideEffect }))
      return { kind: 'allow', approvalRevision: run.approvalPolicy?.revision ?? 0 };
    // Only the host's pinned capability can receive a session-owned waiver.
    // A tool borrowing a bookkeeping tool's display name is not that tool.
    const waiver = input.capabilityId
      ? await waivers
          .waiver({
            runId: run.id,
            tenantId: run.tenantId,
            mode,
            capabilityId: input.capabilityId,
            arguments: input.arguments
          })
          .catch(() => null)
      : null;
    input.signal.throwIfAborted();
    return waiver
      ? { kind: 'allow', approvalRevision: run.approvalPolicy?.revision ?? 0 }
      : {
          kind: 'ask',
          approvalRevision: run.approvalPolicy?.revision ?? 0,
          reason:
            mode === 'always_ask'
              ? '你选择了「请求批准」，此工具操作需要你的同意。'
              : '此操作会修改数据或产生外部影响，需要你的同意。'
        };
  };
}

export function createPgRunToolApprovalPolicy(
  pool: Pool,
  sessionOwnedTools?: () => readonly string[]
): RunToolApprovalPolicy {
  return createRunToolApprovalPolicy(
    new PgRunStore(pool),
    createPgSessionApprovalPolicy(pool, sessionOwnedTools)
  );
}
