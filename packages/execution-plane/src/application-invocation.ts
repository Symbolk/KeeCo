import { goalOperationGuards } from './goal-operation-guard.js';
import { meetingApplicationLaneGuards } from './meeting-application-lane.js';
import { withAgentBindingUse, type AgentBindingUseGuard } from './agent-binding-use.js';
import { createHash } from 'node:crypto';
import {
  executionValueDigest,
  type BoundTool,
  type RunRecord,
  type SqliteRunStore
} from '@keeco/agent-runtime';
import type {
  AppInvocationCapabilityReference,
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
    private readonly withGoalOperation?: <T>(
      run: RunRecord,
      action: () => Promise<T>
    ) => Promise<T>,
    /** Resolves only a currently loaded canonical host capability to its business permission. */
    private readonly applicationOperation?: (
      run: RunRecord,
      tool: BoundTool
    ) => Promise<string | null>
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
    const dispatchCapability = context.application
      ? `app.${context.application.capabilityId}`
      : context.capabilityId;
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
    if (context.application) {
      if (
        !pin?.application ||
        executionValueDigest(pin.application) !== executionValueDigest(context.application) ||
        !this.applicationOperation ||
        (await this.applicationOperation(run, pin)) !== context.capabilityId
      )
        return false;
    } else if (pin?.application) return false;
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
    reference: NativeToolDispatchReference | undefined,
    application?: AppInvocationCapabilityReference
  ) {
    if (!reference || !isApplicationPermission(capability))
      throw new Error('application_native_dispatch_required');
    application = application ? structuredClone(application) : undefined;
    const dispatchCapability = application ? `app.${application.capabilityId}` : capability;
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
      ...(application ? { application } : {}),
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
          // Capture the original authority's settings, task decisions and approval rows.
          // Revalidation below occurs inside these guards; a revoke during collection cannot authorize.
          const queries = [
            {
              sql: 'SELECT revision,enabled,mode,authorization_scope FROM account_capability_settings WHERE owner_id=? AND executor_key=? AND capability=?',
              params: [
                ownerId,
                this.permissions.applicationPolicyKey(capability) ?? 'builtin:assistant',
                this.permissions.applicationPolicyCapability(capability, args)
              ]
            },
            {
              sql: 'SELECT scope,settings_revision,policy_revision FROM capability_task_delegations WHERE run_id=? AND executor_key=? AND capability=? ORDER BY resource_key',
              params: [run.id, 'builtin:assistant', dispatchCapability]
            },
            {
              sql: 'SELECT settings_revision,policy_revision FROM capability_run_refusals WHERE run_id=? AND executor_key=? AND capability=? ORDER BY settings_revision,policy_revision',
              params: [run.id, 'builtin:assistant', dispatchCapability]
            },
            {
              sql: 'SELECT status,arguments_json,tool_name FROM agent_run_tool_approvals WHERE run_id=? AND call_id=?',
              params: [run.id, reference.callId.slice(5)]
            }
          ];
          if (application)
            queries.push({
              sql: 'SELECT revision,enabled,mode,authorization_scope FROM account_capability_settings WHERE owner_id=? AND executor_key=? AND capability=?',
              params: [ownerId, 'builtin:assistant', dispatchCapability]
            });
          for (const query of queries) {
            const rows = (await this.db.query(query.sql, query.params)).rows;
            if (!rows.length) {
              guards.push({ ...query, expectRows: 0 });
              continue;
            }
            const columns = Object.keys(rows[0]!);
            const aggregate = `SELECT json_group_array(json_object(${columns.map((key) => `'${key}',${key}`).join(',')})) AS snapshot FROM (${query.sql})`;
            const snapshot = (await this.db.query(aggregate, query.params)).rows[0]!['snapshot'];
            guards.push({
              sql: `SELECT 1 FROM (${aggregate}) WHERE snapshot=?`,
              params: [...query.params, snapshot!],
              expectRows: 1
            });
          }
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
