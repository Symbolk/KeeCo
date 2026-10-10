import type { ExecutionCommand, ExecutionReceipt, SessionConnectorSelection } from '@keeco/contracts';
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
  ConnectorAuthorizationError,
  type ConnectorAdapter,
  type ConnectorAuthorizationService,
  type ConnectorOperation
} from '@keeco/credentials';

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
  authorizations: () => ConnectorAuthorizationService | null;
  /** Wall-clock bound for one adapter invocation. */
  invokeTimeoutMs?: number;
}

function connectorFailure(error: unknown): { code: string; message: string } {
  if (error instanceof ConnectorAuthorizationError) return { code: error.code, message: error.message };
  if (error instanceof ConnectorToolError) return { code: error.code, message: error.message };
  return {
    code: 'connector_invocation_failed',
    message: error instanceof Error ? error.message : 'Connector invocation failed'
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
    return this.options.authorizations()?.adapterOf(parsed.connectorId) !== null;
  }

  describeCapability(capabilityId: string): ToolCapability | null {
    const parsed = parseConnectorCapability(capabilityId);
    if (!parsed) return null;
    const adapter = this.options.authorizations()?.adapterOf(parsed.connectorId);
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
        error: { code: 'connector_canceled', message: 'connector call was canceled before dispatch' },
        effectReport: { sideEffect: 'none', completed: false }
      };
    try {
      const parsed = parseConnectorCapability(command.capabilityId);
      if (!parsed)
        throw new ConnectorToolError('connector_unavailable', 'capability is not a connector operation');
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
      const authorizations = this.options.authorizations();
      if (!authorizations)
        throw new ConnectorToolError(
          'connector_unavailable',
          'connector authorization service unavailable; call refused (fail closed)'
        );
      const adapter = authorizations.adapterOf(parsed.connectorId);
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
      const sealed = run.binding.tools.find(
        (entry) => entry.capability === command.capabilityId
      );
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
      // LIVE revalidation — the revoke/expiry/scope propagation point. The
      // sealed pin names WHAT was consented; this call proves it STILL holds.
      await authorizations.authorizeUse(run.tenantId, principal.subject.id, {
        connectorId: sealed.connector.connectorId,
        authorizationId: sealed.connector.authorizationId,
        operations: [parsed.operationId]
      });
      const input = toolUserArguments(call.input);
      const credential = await authorizations.credentialOf(
        run.tenantId,
        sealed.connector.authorizationId
      );
      const output = await this.invokeWithRefresh(
        authorizations,
        adapter,
        parsed.operationId,
        run.tenantId,
        sealed.connector.authorizationId,
        credential,
        input,
        runtime?.signal
      );
      const operation = adapter.operations.find((entry) => entry.id === parsed.operationId)!;
      return {
        ...base,
        outcome: 'succeeded',
        output,
        effectReport: { sideEffect: operation.effect, completed: true }
      };
    } catch (error) {
      const failure = connectorFailure(error);
      // A cancel that reached the adapter settles canceled, effect honestly
      // unknown when the operation could have performed one.
      const operation = parseConnectorCapability(command.capabilityId);
      const adapter = operation
        ? this.options.authorizations()?.adapterOf(operation.connectorId) ?? null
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

  /**
   * One invoke, plus exactly one refresh-retry when the adapter reports a
   * refreshable token expiry. Everything else (including a failed refresh)
   * settles as the terminal outcome it is.
   */
  private async invokeWithRefresh(
    authorizations: ConnectorAuthorizationService,
    adapter: ConnectorAdapter,
    operationId: string,
    tenantId: string,
    authorizationId: string,
    credential: unknown,
    input: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const invokeOnce = async (token: unknown) =>
      this.withTimeout(adapter.invoke(operationId, token, input, signal ? { signal } : {}), signal);
    try {
      return await invokeOnce(credential);
    } catch (error) {
      if (!isRefreshableExpiry(error)) throw error;
      const refreshed = await authorizations.refreshForInvoke(tenantId, authorizationId);
      if (!refreshed.ok)
        throw new ConnectorAuthorizationError(
          'connector_expired',
          'connector authorization expired and could not be refreshed'
        );
      return await invokeOnce(refreshed.credential);
    }
  }

  /** Bounds one adapter invocation; cancel settles through the same signal. */
  private withTimeout(
    promise: Promise<Record<string, unknown>>,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const timeoutMs = this.options.invokeTimeoutMs ?? 30_000;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new ConnectorToolError('connector_timeout', `connector invocation timed out`)),
        timeoutMs
      );
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new ConnectorToolError('connector_canceled', 'connector invocation was canceled'));
        },
        { once: true }
      );
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        }
      );
    });
  }
}

function isRefreshableExpiry(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'tokenExpired' in error &&
    (error as { tokenExpired?: unknown }).tokenExpired === true
  );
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
  authorizations: () => ConnectorAuthorizationService | null,
  principal: ExecutionPrincipal,
  selections: readonly SessionConnectorSelection[]
): Promise<readonly BoundTool[]> {
  if (principal.subject.kind !== 'user')
    throw new ConnectorAuthorizationError(
      'connector_unauthorized',
      'connector authorizations are usable only by user principals'
    );
  const service = authorizations();
  if (!service)
    throw new ConnectorAuthorizationError(
      'connector_unauthorized',
      'connector authorization service unavailable'
    );
  const tools: BoundTool[] = [];
  for (const selection of selections) {
    const facts = await service.authorizeUse(principal.tenantId, principal.subject.id, selection);
    const adapter = service.adapterOf(facts.connectorId);
    if (!adapter)
      throw new ConnectorAuthorizationError(
        'connector_unknown',
        `connector ${facts.connectorId} is not composed on this runtime`
      );
    for (const operation of selection.operations) {
      const entry = adapter.operations.find((candidate) => candidate.id === operation);
      if (!entry)
        throw new ConnectorAuthorizationError(
          'connector_unknown',
          `connector ${facts.connectorId} does not expose operation ${operation}`
        );
      const pin: BoundConnectorTool = {
        connectorId: facts.connectorId,
        authorizationId: facts.authorizationId,
        ownerUserId: facts.ownerUserId,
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
