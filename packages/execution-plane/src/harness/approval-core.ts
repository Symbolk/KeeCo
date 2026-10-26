import { isOfficeMetadataDiscovery } from '../session-internal-tools.js';
import { requiresToolApproval, effectiveApprovalMode } from '@keeco/agent-runtime/portable';
import type { RunStore, ToolApprovalPolicy } from '@keeco/agent-runtime';
import type { PreToolDecision } from '@keeco/harness/runtime/tools';
import type { CapabilityPermissions, capabilityDefinition } from '../capability-permissions.js';
import { permissionSource, permissionDigest } from '@keeco/plugins/builtin/permissions';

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
export function createRunToolApprovalPolicyCore(
  store: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>,
  waivers: ToolApprovalPolicy,
  permissions?: Pick<CapabilityPermissions, 'offer' | 'allows'> &
    Partial<Pick<CapabilityPermissions, 'definition' | 'refreshAvailability'>>,
  definitionFor?: typeof capabilityDefinition
): RunToolApprovalPolicy {
  return async (input) => {
    input.signal.throwIfAborted();
    const run = await store.getRun(input.runId);
    if (!run || run.tenantId !== input.tenantId || run.status !== 'running' || run.barrier.active)
      return { kind: 'deny', reason: 'approval_run_unavailable' };
    if (run.input.sessionContext && !(await store.revalidateSessionRun?.(run.id))?.ok)
      return { kind: 'deny', reason: 'session_authorization_revoked' };
    await permissions?.refreshAvailability?.([input.toolName ?? input.capabilityId ?? '']);
    input.signal.throwIfAborted();
    const mode = effectiveApprovalMode(run) ?? 'on_demand';
    if (!['always_ask', 'on_demand', 'full_access'].includes(mode))
      return { kind: 'deny', reason: 'approval_mode_invalid' };
    const definition = permissions?.definition
      ? permissions.definition(input.toolName ?? input.capabilityId ?? '', run)
      : input.capabilityId
        ? definitionFor?.(input.capabilityId)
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
      return { kind: 'deny', reason: `capability_unavailable${'unavailableReason' in definition && definition.unavailableReason ? `: ${definition.unavailableReason}` : ''}` };
    if (permissions && definition && run.input.principal) {
      const offer = await permissions.offer(
        run,
        definition.id,
        input.toolArguments ?? input.arguments
      );
      if (!offer) {
        // The offer may refresh host readiness again after the first check.
        // An environment disappearing is not an account/enterprise refusal.
        const current = permissions.definition?.(definition.id, run);
        if (current && !current.registered)
          return {
            kind: 'deny',
            reason: `capability_unavailable${'unavailableReason' in current && current.unavailableReason ? `: ${current.unavailableReason}` : ''}`
          };
        return {
          kind: 'deny',
          reason: '此能力已被停用，或当前资源及企业策略禁止使用。',
          info: { name: 'CapabilityPolicyError', code: 'CAPABILITY_POLICY_DENIED' }
        };
      }
      if (
        !(await permissions.allows(
          permissionSource(run.input.principal),
          offer,
          run,
          input.toolArguments ?? input.arguments
        ))
      )
        return {
          kind: 'ask',
          requiresAuthorization: true,
          approvalRevision: run.approvalPolicy?.revision ?? 0,
          reason: `允许本次使用「${offer.title}」？`
        };
    }
    if (isOfficeMetadataDiscovery(input.capabilityId ?? '', input.toolArguments ?? input.arguments))
      return { kind: 'allow', approvalRevision: run.approvalPolicy?.revision ?? 0 };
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
