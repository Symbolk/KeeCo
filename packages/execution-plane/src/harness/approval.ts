import type { SystemCapabilitySource } from '../system-capability-catalog.js';
import type { Pool } from 'pg';
import { PgRunStore, requiresToolApproval, effectiveApprovalMode } from '@keeco/agent-runtime';
import type { RunStore, ToolApprovalPolicy } from '@keeco/agent-runtime';
import type { PreToolDecision } from '@keeco/harness/runtime/tools';
import { createPgSessionApprovalPolicy } from '../session-approval-policy.js';
import {
  CapabilityPermissions,
  capabilityDefinition,
  permissionSource,
  permissionDigest
} from '../capability-permissions.js';

export type RunToolApprovalPolicy = (input: {
  runId: string;
  tenantId: string;
  capabilityId?: string;
  toolName?: string;
  toolArguments?: Record<string, unknown>;
  toolOperation?: string;
  toolSchema?: unknown;
  arguments: Record<string, unknown>;
  sideEffect: 'none' | 'idempotent' | 'external-unknown';
  signal: AbortSignal;
}) => Promise<PreToolDecision>;

/** Read the persisted Run policy, never an unacknowledged UI choice or model arguments.
 * Every process (including recovery) resolves policy through this same port. */
export function createRunToolApprovalPolicy(
  store: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>,
  waivers: ToolApprovalPolicy,
  permissions?: Pick<CapabilityPermissions, 'offer' | 'allows'> &
    Partial<Pick<CapabilityPermissions, 'definition'>>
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
    const definition = permissions?.definition
      ? permissions.definition(input.toolName ?? input.capabilityId ?? '', run)
      : input.capabilityId
        ? capabilityDefinition(input.capabilityId)
        : undefined;
    if (permissions?.definition && input.toolName && input.capabilityId && !definition)
      return { kind: 'deny', reason: 'capability_unavailable' };
    if (
      definition &&
      input.toolSchema !== undefined &&
      (('schema' in definition &&
        permissionDigest(definition.schema) !== permissionDigest(input.toolSchema)) ||
        ('operation' in definition ? definition.operation : undefined) !== input.toolOperation ||
        ('sideEffect' in definition && definition.sideEffect !== input.sideEffect))
    )
      return { kind: 'deny', reason: 'capability_registration_changed' };
    if (definition && 'capability' in definition && definition.capability !== input.capabilityId)
      return { kind: 'deny', reason: 'capability_registration_changed' };
    if (definition && 'registered' in definition && !definition.registered)
      return { kind: 'deny', reason: 'capability_unavailable' };
    if (permissions && definition && run.input.principal) {
      const offer = await permissions.offer(
        run,
        definition.id,
        input.toolArguments ?? input.arguments
      );
      if (!offer)
        return {
          kind: 'deny',
          reason: '此能力未获允许，或当前资源及企业策略不允许使用。请在能力与授权中查看。'
        };
      if (await permissions.allows(permissionSource(run.input.principal), offer, run))
        return { kind: 'allow', approvalRevision: run.approvalPolicy?.revision ?? 0 };
      return { kind: 'deny', reason: '能力授权已变更，请在能力与授权中查看。' };
    }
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
    if (waiver === 'authorization-denied')
      return { kind: 'deny', reason: 'capability_permission_denied' };
    return waiver && waiver !== 'authorization-required'
      ? { kind: 'allow', approvalRevision: run.approvalPolicy?.revision ?? 0 }
      : {
          kind: 'ask',
          ...(waiver === 'authorization-required' ? { requiresAuthorization: true } : {}),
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
  sessionOwnedTools?: () => readonly string[],
  catalog?: SystemCapabilitySource
): RunToolApprovalPolicy {
  return createRunToolApprovalPolicy(
    new PgRunStore(pool),
    createPgSessionApprovalPolicy(pool, sessionOwnedTools, catalog),
    new CapabilityPermissions(pool, catalog)
  );
}
