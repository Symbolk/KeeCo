import type {
  ExecutionCommand,
  ExecutionReceipt,
  SessionConnectorSelection
} from '@keeco/contracts';
import type {
  BoundConnectorTool,
  BoundTool,
  ExecutionPrincipal,
  ExecutionRuntimeContext,
  ExecutionTarget,
  InvocationContext,
  RunStore,
  ToolCapability
} from '@keeco/agent-runtime';
import { toolUserArguments } from '@keeco/agent-runtime';
import {
  CONNECTOR_OPERATION_DEFAULT_VERSION,
  ConnectionError,
  ConnectorInvokeError,
  ConnectorEffectUnknownError,
  type ConnectorAdapter,
  type ConnectionsService,
  type ConnectorOperation
} from '@keeco/connections';

/**
 * T6 连接器授权执行目标: the execution target behind every
 * `connector.<connectorId>.<operationId>` capability.
 *
 * The binding seals ONLY the authorization reference (BoundConnectorTool —
 * account choice, visibility, granted operations); the credential material
 * stays in the credential seam for the whole run. Every dispatch re-validates
 * the authorization LIVE (`authorizeUse`), so a revoked account, an expired
 * token that cannot refresh, a personal authorization used by another member,
 * or an operation outside the consent set refuses AT DISPATCH TIME with the
 * same vocabulary admission used (撤销传播) — a previously sealed binding can
 * never keep calling a removed account.
 *
 * Token refresh: exactly ONE refresh-and-retry per dispatch, and only when
 * the adapter reports a refreshable token expiry. The rotation happens under
 * the credential seam's record lock; a refresh that answers 'expired' ends
 * the authorization's usable life and the call settles honestly as failed.
 *
 * The adapter is first-party operator-composed code (§6.4), so this target is
 * local-trusted like the workflow lane — but its EFFECT classification comes
 * from the adapter's operation catalog, so approval gates still see external
 * side effects for what they are.
 */

export const CONNECTOR_TARGET_ID = 'connector-target';
export const CONNECTOR_CAPABILITY_PREFIX = 'connector.';
/** Parses `connector.<connectorId>.<operationId>`; null when not one. */
export function parseConnectorCapability(
  capabilityId: string
): { connectorId: string; operationId: string } | null {
  if (!capabilityId.startsWith(CONNECTOR_CAPABILITY_PREFIX)) return null;
  const rest = capabilityId.slice(CONNECTOR_CAPABILITY_PREFIX.length);
  const dot = rest.indexOf('.');
  if (dot <= 0 || dot === rest.length - 1) return null;
  const connectorId = rest.slice(0, dot);
  const operationId = rest.slice(dot + 1);
  if (operationId.includes('.')) return null;
  return { connectorId, operationId };
}

/** Typed guard failure — the code lands verbatim in the call's error record. */
class ConnectorToolError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ConnectorToolError';
  }
}

export interface ConnectorToolTargetOptions {
  store: RunStore;
  /**
   * The credential seam's authorization service, resolved LAZILY: both
   * entrypoints compose the target before (or independently of) the credential
   * composition, and absence must fail closed, never guess.
   */
  connections: () => ConnectionsService | null;
  /** Wall-clock bound for one adapter invocation. */
  invokeTimeoutMs?: number;
}

function connectorFailure(error: unknown): { code: string; message: string } {
  if (error instanceof ConnectionError) return { code: error.code, message: error.message };
  if (error instanceof ConnectorInvokeError || error instanceof ConnectorToolError)
    return { code: error.code, message: error.message };
  return {
    code: 'connector_invocation_failed',
    message: 'External service request failed'
  };
}

export class ConnectorToolTarget implements ExecutionTarget {
  readonly id = CONNECTOR_TARGET_ID;
  readonly kind = 'local-trusted' as const;
  readonly trusted = true;
  private closed = false;
  private readonly controllers = new Set<AbortController>();
  private readonly jobs = new Set<Promise<ExecutionReceipt>>();

  constructor(private readonly options: ConnectorToolTargetOptions) {}

  canExecute(capabilityId: string): boolean {
    if (this.closed) return false;
    const parsed = parseConnectorCapability(capabilityId);
    if (!parsed) return false;
    return this.describeCapability(capabilityId) !== null;
  }

  describeCapability(capabilityId: string): ToolCapability | null {
    const parsed = parseConnectorCapability(capabilityId);
    if (!parsed) return null;
    const adapter = this.options.connections()?.adapterOf(parsed.connectorId);
    if (!adapter) return null;
    const operation = adapter.operations.find((entry) => entry.id === parsed.operationId);
    if (!operation) return null;
    return describeAdapterCapability(adapter, operation);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const controller of this.controllers)
      controller.abort(new Error('Connector execution target closed'));
    await Promise.allSettled([...this.jobs]);
  }

  execute(command: ExecutionCommand, runtime?: ExecutionRuntimeContext): Promise<ExecutionReceipt> {
    const controller = new AbortController();
    this.controllers.add(controller);
    const signal = runtime?.signal
      ? AbortSignal.any([runtime.signal, controller.signal])
      : controller.signal;
    const job = this.executeCommand(command, { ...runtime, signal }).finally(() => {
      this.controllers.delete(controller);
      this.jobs.delete(job);
    });
    this.jobs.add(job);
    return job;
  }

  private async executeCommand(
    command: ExecutionCommand,
    runtime?: ExecutionRuntimeContext
  ): Promise<ExecutionReceipt> {
    const base = { attemptId: command.attemptId, leaseGeneration: command.leaseGeneration };
    // Pre-abort settles canceled with NO effect claim — the adapter was never
    // entered (§151: late responses for abandoned calls must not guess).
    if (runtime?.signal?.aborted)
      return {
        ...base,
        outcome: 'canceled',
        error: {
          code: 'connector_canceled',
          message: 'connector call was canceled before dispatch'
        },
        effectReport: { sideEffect: 'none', completed: false }
      };
    try {
      const parsed = parseConnectorCapability(command.capabilityId);
      if (!parsed)
        throw new ConnectorToolError(
          'connector_unavailable',
          'capability is not a connector operation'
        );
      const invocation = command.input['invocation'] as InvocationContext | undefined;
      if (
        !invocation ||
        invocation.callId !== command.callId ||
        invocation.attemptId !== command.attemptId ||
        invocation.generation !== command.leaseGeneration
      )
        throw new ConnectorToolError(
          'connector_invocation_invalid',
          'dispatch envelope does not match the claimed call'
        );
      const connections = this.options.connections();
      if (!connections)
        throw new ConnectorToolError(
          'connector_unavailable',
          'connector authorization service unavailable; call refused (fail closed)'
        );
      const adapter = connections.adapterOf(parsed.connectorId);
      if (!adapter)
        throw new ConnectorToolError(
          'connector_unknown',
          `connector ${parsed.connectorId} is not composed on this runtime`
        );
      const run = await this.options.store.getRun(invocation.runId);
      if (
        !run?.binding ||
        run.status !== 'running' ||
        run.leaseGeneration !== command.leaseGeneration ||
        run.binding.closureDigest !== invocation.bindingDigest ||
        run.tenantId !== invocation.principal.tenantId ||
        run.workspaceId !== invocation.principal.workspaceId ||
        run.input.principal?.subject.id !== invocation.principal.subjectId ||
        run.input.principal?.subject.kind !== invocation.principal.subjectKind ||
        !run.binding.tools.some(
          (entry) =>
            entry.capability === command.capabilityId &&
            entry.capabilityVersion === command.capabilityVersion
        )
      )
        throw new ConnectorToolError(
          'connector_binding_invalid',
          'run no longer matches the sealed binding backing this dispatch'
        );
      if (
        run.input.sessionContext &&
        !(await this.options.store.revalidateSessionRun?.(run.id))?.ok
      )
        throw new ConnectorToolError(
          'session_authorization_revoked',
          'the session no longer authorizes this run'
        );
      const call = (await this.options.store.listCalls(run.id, ['dispatched'])).find(
        (entry) =>
          entry.id === command.callId &&
          entry.capabilityId === command.capabilityId &&
          entry.generation === command.leaseGeneration
      );
      if (!call)
        throw new ConnectorToolError('connector_call_invalid', 'dispatched call not found');
      const sealed = run.binding.tools.find((entry) => entry.capability === command.capabilityId);
      if (!sealed?.connector)
        throw new ConnectorToolError(
          'connector_unsealed',
          'the connector capability requires its sealed authorization pin'
        );
      if (
        sealed.connector.connectorId !== parsed.connectorId ||
        !sealed.connector.grantedOperations.includes(parsed.operationId)
      )
        throw new ConnectorToolError(
          'connector_unsealed',
          'sealed authorization pin does not cover this operation'
        );
      const principal = run.input.principal;
      if (!principal || principal.subject.kind !== 'user')
        throw new ConnectorToolError(
          'connector_user_required',
          'connector calls require a user-subject run (the authorizing account)'
        );
      // The connections plugin owns final permission validation, credential use and refresh.
      const output = await connections.invoke(
        run.tenantId,
        principal.subject.id,
        { ...sealed.connector, operations: sealed.connector.grantedOperations },
        parsed.operationId,
        toolUserArguments(call.input),
        runtime?.signal ? { signal: runtime.signal } : {},
        this.options.invokeTimeoutMs
      );
      const operation = adapter.operations.find((entry) => entry.id === parsed.operationId)!;
      const resultFailure = adapter.resultFailure?.(parsed.operationId, output);
      if (resultFailure)
        return {
          ...base,
          outcome: resultFailure.outcome ?? 'failed',
          output,
          error: { code: resultFailure.code, message: resultFailure.message },
          ...(resultFailure.outcome === 'external-unknown'
            ? {}
            : { effectReport: { sideEffect: operation.effect, completed: false } })
        };
      return {
        ...base,
        outcome: 'succeeded',
        output,
        effectReport: { sideEffect: operation.effect, completed: true }
      };
    } catch (error) {
      const failure = connectorFailure(error);
      if (error instanceof ConnectorEffectUnknownError)
        return { ...base, outcome: 'external-unknown', error: failure };
      // A cancel that reached the adapter settles canceled, effect honestly
      // unknown when the operation could have performed one.
      const operation = parseConnectorCapability(command.capabilityId);
      const adapter = operation
        ? (this.options.connections()?.adapterOf(operation.connectorId) ?? null)
        : null;
      const effect =
        adapter && operation
          ? (adapter.operations.find((entry) => entry.id === operation.operationId)?.effect ??
            'external-unknown')
          : 'none';
      if (runtime?.signal?.aborted)
        return {
          ...base,
          outcome: 'canceled',
          error: { code: 'connector_canceled', message: failure.message },
          effectReport: { sideEffect: effect, completed: false }
        };
      return {
        ...base,
        outcome: 'failed',
        error: failure,
        effectReport: { sideEffect: effect, completed: false }
      };
    }
  }
}

/** Shared by the target and the app-side submission resolver (one shape). */
export function describeAdapterCapability(
  adapter: ConnectorAdapter,
  operation: ConnectorOperation
): ToolCapability {
  return {
    id: `connector.${adapter.id}.${operation.id}`,
    version: operation.version ?? CONNECTOR_OPERATION_DEFAULT_VERSION,
    sideEffect: operation.effect,
    ...(operation.description ? { description: operation.description } : {}),
    ...(operation.inputSchema ? { inputSchema: operation.inputSchema } : {}),
    async run() {
      throw new Error('Connector operations require sealed dispatch');
    }
  };
}

/**
 * The session admission resolver behind ExecutionBindingAuthority's
 * `sessionConnectors` dep (both entrypoints compose the same function).
 * Re-validates every selection LIVE against the credential seam and returns
 * sealed BoundTool pins — one per selected operation. Any refusal (unknown
 * connector, missing/revoked/expired authorization, cross-account personal
 * use, operation outside the consent set, non-user principal) throws, and the
 * authority answers `connector_unauthorized` at admission.
 */
export async function resolveSessionConnectors(
  connections: () => ConnectionsService | null,
  principal: ExecutionPrincipal,
  selections: readonly SessionConnectorSelection[]
): Promise<readonly BoundTool[]> {
  if (principal.subject.kind !== 'user')
    throw new ConnectionError(
      'connector_unauthorized',
      'connector connections are usable only by user principals'
    );
  const service = connections();
  if (!service)
    throw new ConnectionError(
      'connector_unauthorized',
      'connector authorization service unavailable'
    );
  const tools: BoundTool[] = [];
  for (const selection of selections) {
    const facts = await service.authorizeUse(principal.tenantId, principal.subject.id, selection);
    const adapter = service.adapterOf(facts.connectorId);
    if (!adapter)
      throw new ConnectionError(
        'connector_unknown',
        `connector ${facts.connectorId} is not composed on this runtime`
      );
    for (const operation of selection.operations) {
      const entry = adapter.operations.find((candidate) => candidate.id === operation);
      if (!entry)
        throw new ConnectionError(
          'connector_unknown',
          `connector ${facts.connectorId} does not expose operation ${operation}`
        );
      const pin: BoundConnectorTool = {
        connectorId: facts.connectorId,
        connectionId: facts.connectionId,
        ownerAccountId: facts.ownerAccountId,
        visibility: facts.visibility,
        accountLabel: facts.accountLabel,
        grantedOperations: [...facts.grantedOperations]
      };
      tools.push({
        capability: `connector.${facts.connectorId}.${operation}`,
        capabilityVersion: entry.version ?? CONNECTOR_OPERATION_DEFAULT_VERSION,
        plugin: null,
        operations: [operation],
        connector: pin
      });
    }
  }
  return tools;
}
