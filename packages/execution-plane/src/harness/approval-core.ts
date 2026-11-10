import { isOfficeMetadataDiscovery } from '../session-internal-tools.js';
import { operationRisk } from '../operation-risk.js';
import {
  requiresToolApproval,
  effectiveApprovalMode,
  executionValueDigest
} from '@keeco/agent-runtime/portable';
import type { RunStore, ToolApprovalPolicy } from '@keeco/agent-runtime';
import type { PreToolDecision } from '@keeco/harness/runtime/tools';
import type { CapabilityPermissions, capabilityDefinition } from '../capability-permissions.js';
import { permissionSource, permissionDigest } from '@keeco/plugins/builtin/permissions';

export type RunToolApprovalPolicy = (input: {
  preparation?: import('@keeco/contracts').NativeToolPreparationReference;
  runId: string;
  tenantId: string;
  callId?: string;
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
    Partial<
      Pick<
        CapabilityPermissions,
        | 'declareApplicationCall'
        | 'definition'
        | 'refreshAvailability'
        | 'recordDelegation'
        | 'denialReason'
        | 'officeTaskAllows'
      >
    >,
  definitionFor?: typeof capabilityDefinition
): RunToolApprovalPolicy {
  return async (input) => {
    input.signal.throwIfAborted();
    const run = await store.getRun(input.runId);
    if (!run || run.tenantId !== input.tenantId || run.status !== 'running' || run.barrier.active)
      return { kind: 'deny', reason: 'approval_run_unavailable' };
    if (run.input.sessionContext && !(await store.revalidateSessionRun?.(run.id))?.ok)
      return { kind: 'deny', reason: 'session_authorization_revoked' };
    const operation = run.binding?.goalOperation;
    const chosenOperation =
      operation && (input.toolName ?? input.capabilityId) === operation.capability;
    if (
      chosenOperation &&
      executionValueDigest(input.toolArguments ?? input.arguments) !== operation.argumentsDigest
    )
      return { kind: 'deny', reason: '改期参数与用户选择不符。请核对原指令中的完整参数。' };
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
    const risk = operationRisk({
      id: input.toolName ?? input.capabilityId ?? '',
      ...(definition && 'operation' in definition && definition.operation
        ? { operation: definition.operation }
        : {}),
      sideEffect:
        definition && 'sideEffect' in definition ? definition.sideEffect : input.sideEffect
    });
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
      return {
        kind: 'deny',
        reason: `capability_unavailable${'unavailableReason' in definition && definition.unavailableReason ? `: ${definition.unavailableReason}` : ''}`
      };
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
    if (waiver === 'authorization-denied')
      return { kind: 'deny', reason: 'capability_permission_denied' };
    let mandatory = !!chosenOperation || waiver === 'confirmation-required';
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
        const denial = await permissions.denialReason?.(
          run,
          definition.id,
          input.toolArguments ?? input.arguments
        );
        return {
          kind: 'deny',
          reason: denial?.message ?? '当前授权或资源策略不允许此操作。',
          info: { name: 'CapabilityPolicyError', code: denial?.code ?? 'CAPABILITY_POLICY_DENIED' }
        };
      }
      try {
        await permissions.declareApplicationCall?.(
          input.preparation,
          run,
          definition.id,
          input.toolArguments ?? input.arguments,
          offer
        );
      } catch {
        return { kind: 'deny', reason: 'application_call_declaration_required' };
      }
      mandatory ||= offer.requiresConfirmation === true;
      if (
        !(await permissions.allows(
          permissionSource(run.input.principal),
          offer,
          run,
          input.toolArguments ?? input.arguments,
          undefined,
          input.callId
        ))
      )
        return {
          kind: 'ask',
          operationRisk: risk,
          requiresAuthorization: true,
          approvalReason: mandatory ? 'mandatory-confirmation' : 'delegation-required',
          approvalRevision: run.approvalPolicy?.revision ?? 0,
          reason: `「${offer.title}」尚未授权给当前智能体。`
        };
      if (input.callId)
        await permissions.recordDelegation?.(
          run,
          offer,
          input.callId,
          input.toolArguments ?? input.arguments
        );
    }
    input.signal.throwIfAborted();
    if (mandatory)
      return {
        kind: 'ask',
        operationRisk: risk,
        approvalReason: 'mandatory-confirmation',
        approvalRevision: run.approvalPolicy?.revision ?? 0,
        reason: '此操作必须由你逐次确认。'
      };
    if (
      (mode === 'on_demand' &&
        (await permissions?.officeTaskAllows?.(
          run,
          input.toolName ?? input.capabilityId ?? '',
          input.toolArguments ?? input.arguments
        ))) ||
      isOfficeMetadataDiscovery(input.capabilityId ?? '', input.toolArguments ?? input.arguments) ||
      waiver === 'session-owned' ||
      !requiresToolApproval(mode, { kind: 'tool', sideEffect: input.sideEffect })
    )
      return { kind: 'allow', approvalRevision: run.approvalPolicy?.revision ?? 0 };
    return {
      kind: 'ask',
      operationRisk: risk,
      approvalReason: 'operation-confirmation',
      approvalRevision: run.approvalPolicy?.revision ?? 0,
      reason:
        mode === 'always_ask'
          ? '你选择了「请求批准」，此工具操作需要你的同意。'
          : '此操作会新建、修改数据或产生外部影响，需要你的同意。'
    };
  };
}
