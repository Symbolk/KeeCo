import { goalOperationGuards } from './goal-operation-guard.js';
import { meetingApplicationLaneGuards } from './meeting-application-lane.js';
import { withAgentBindingUse, type AgentBindingUseGuard } from './agent-binding-use.js';
import { createHash } from 'node:crypto';
import { executionValueDigest, type RunRecord, type SqliteRunStore } from '@keeco/agent-runtime';
import type {
  AuthorizationRequest,
  NativeToolDispatchReference,
  Principal
} from '@keeco/contracts';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import type { CapabilityPermissions } from './capability-permissions-core.js';
import { applicationDomain, isApplicationPermission } from './application-permission-port.js';

/** Existing Run/delegation and CapabilityPermissions authorities, composed at native dispatch. */
export class SqliteApplicationInvocation {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly runs: SqliteRunStore,
    private readonly permissions: CapabilityPermissions,
    private readonly principalOf: (runId: string) => Promise<Principal | null>,
    private readonly withBindingCommitGuard?: AgentBindingUseGuard,
    private readonly withGoalOperation?: <T>(run: RunRecord, action: () => Promise<T>) => Promise<T>
  ) {}
  async evaluate(request: AuthorizationRequest, run: RunRecord): Promise<boolean> {
    const context = request.context,
      reference = context?.nativeTool;
    if (
      request.action !== 'application.invoke' ||
      request.resource.type !== applicationDomain(context?.capabilityId ?? '') ||
      !context?.capabilityId ||
      !isApplicationPermission(context.capabilityId) ||
      !reference ||
      reference.runId !== run.id ||
      context.callId !== reference.callId ||
      context.attemptId !== reference.attemptId ||
      context.generation !== run.leaseGeneration ||
      request.resource.id !== run.input.principal?.localOwnerAuthentication?.ownerId
    )
      return false;
    if (context.application) return false;
    const dispatchCapability = context.capabilityId;
    const operation = run.binding?.goalOperation;
    if (
      operation &&
      (dispatchCapability !== operation.capability ||
        context.argumentsDigest !== operation.argumentsDigest)
    )
      return false;
    const observed = await this.runs.readNativeToolDispatch(reference);
    const definition = this.permissions.definition(dispatchCapability, run);
    const pin = run.binding?.tools.find((tool) => tool.capability === dispatchCapability);
    if (
      executionValueDigest(context.pluginComponent ?? null) !==
      executionValueDigest(pin?.component ?? null)
    )
      return false;
    if (pin?.application) return false;
    if (
      !observed ||
      !definition ||
      !('schema' in definition) ||
      !definition.registered ||
      !pin ||
      context.operationVersion !== pin.capabilityVersion ||
      context.operation !== context.capabilityId ||
      observed.capabilityId !== dispatchCapability ||
      observed.capabilityVersion !== pin.capabilityVersion ||
      !('sideEffect' in definition) ||
      observed.sideEffect !== definition.sideEffect ||
      observed.schemaDigest !==
        `sha256:${createHash('sha256').update(JSON.stringify(definition.schema)).digest('hex')}` ||
      context.argumentsDigest !== executionValueDigest(observed.arguments)
    )
      return false;
    await this.permissions.assertCall(
      run,
      dispatchCapability,
      observed.arguments,
      reference.callId.slice(5)
    );
    return true;
  }
  async invocation(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>,
    reference: NativeToolDispatchReference | undefined
  ) {
    if (!reference || !isApplicationPermission(capability))
      throw new Error('application_native_dispatch_required');
    const dispatchCapability = capability;
    const principal = await this.principalOf(run.id);
    const pin = run.binding?.tools.find((tool) => tool.capability === dispatchCapability);
    if (principal?.kind !== 'agent-run' || principal.initiator.kind !== 'local-owner' || !pin)
      throw new Error('application_run_authority_required');
    const context = {
      capabilityId: capability,
      operation: capability,
      operationVersion: pin.capabilityVersion,
      callId: reference.callId,
      attemptId: reference.attemptId,
      generation: reference.generation,
      nativeTool: reference,
      ...(pin.component ? { pluginComponent: structuredClone(pin.component) } : {}),
      argumentsDigest: executionValueDigest(args)
    };
    const request: AuthorizationRequest = {
      principal,
      action: 'application.invoke',
      resource: {
        type: applicationDomain(capability)!,
        id: principal.initiator.ownerId,
        scope: principal.scope
      },
      context
    };
    if (!(await this.evaluate(request, run))) throw new Error('application_dispatch_invalid');
    const ownerId = principal.initiator.ownerId;
    return {
      ownerId,
      invocation: {
        kind: 'agent' as const,
        principal,
        context,
        withCommitGuard: async <T>(action: () => Promise<T>) => {
          const guards: SqliteStatement[] = await this.runs.nativeUseGuards(
            reference,
            capability.startsWith('session.meeting.')
              ? (live) => meetingApplicationLaneGuards(this.db, live, capability)
              : undefined
          );
          guards.push(
            ...goalOperationGuards(
              run,
              dispatchCapability,
              context.argumentsDigest,
              reference.callId.slice(5)
            )
          );
          return this.db.withCommitGuard(guards, async () => {
            const live = await this.runs.getRun(run.id);
            if (!live || !(await this.evaluate(request, live)))
              throw new Error('application_dispatch_invalid');
            const definition = this.permissions.definition(dispatchCapability, live);
            const execute = () =>
              withAgentBindingUse(
                live.binding,
                this.withBindingCommitGuard,
                action,
                definition && 'sideEffect' in definition
                  ? definition.sideEffect
                  : 'external-unknown',
                dispatchCapability
              );
            if (!live.binding?.goalOperation) return execute();
            if (!this.withGoalOperation) throw new Error('goal_operation_not_authorized');
            return this.withGoalOperation(live, execute);
          });
        }
      }
    };
  }
}
