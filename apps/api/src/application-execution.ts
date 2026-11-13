import { createHash } from 'node:crypto';
import {
  executionValueDigest,
  invocationOf,
  isBindingIntact,
  type ExecutionTarget,
  type InvocationContext,
  type RunRecord,
  type SqliteRunStore,
  type ToolCapability
} from '@keeco/agent-runtime';
import type { AppOwner, NativeToolDispatchReference } from '@keeco/contracts';
import type { ApplicationService } from '@keeco/app-store';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import { HarnessError } from '@keeco/harness/runtime/types';
import type { SqliteDatabase } from '@keeco/storage';
import {
  createSqliteLedgerNativeRunResolver,
  nativeToolDispatchOf,
  type CapabilityPermissions,
  type SystemCapability
} from '@keeco/execution-plane';
import { mapMcpOutcome } from '@keeco/protocol-mcp';
import { ApplicationSessionAuthority } from './application-session-authority.js';
import type { ApplicationHostExecution } from './application-host-execution.js';
import type { ApplicationMcpRuntime } from './application-mcp-runtime.js';

type Source = NonNullable<Awaited<ReturnType<ApplicationService['resolveCapability']>>>;
type Registration = { source: Source; definition: ToolDefinition; dispose(): void };
type Active = {
  reference: NativeToolDispatchReference;
  capability: string;
  argumentsDigest: string;
  signal: AbortSignal;
};

/** Canonical App tools in the existing Harness registry and original Run ledger.
 * This class cannot mint dispatches, approve calls, or grant connection access. */
export class ApplicationExecution {
  private history: SystemCapability[] = [];
  permissionCatalog() {
    return this.history;
  }
  private readonly registrations = new Map<string, Registration>();
  private readonly active = new Map<string, Active>();
  private readonly jobs = new Set<Promise<unknown>>();
  private refreshFlight: Promise<void> | undefined;
  private closed = false;
  private readonly stop = new AbortController();
  constructor(
    private readonly options: {
      applications: ApplicationService;
      mcp?: ApplicationMcpRuntime;
      host: ApplicationHostExecution;
      sessions: ApplicationSessionAuthority;
      runs: SqliteRunStore;
      database: SqliteDatabase;
      permissions: CapabilityPermissions;
      owner(): Promise<{ owner: AppOwner; tenantId: string } | null>;
      register(definitions: readonly ToolDefinition[]): () => void;
    }
  ) {}

  readonly target: ExecutionTarget = {
    id: 'canonical-applications',
    kind: 'local-trusted',
    trusted: true,
    canExecute: (id) => !this.closed && this.registrations.has(id),
    describeCapability: (id) => this.describe(id),
    // The original Harness dispatch is mandatory; legacy agent_calls commands
    // do not carry that proof and must not manufacture a native attempt.
    execute: async (command) => ({
      attemptId: command.attemptId,
      leaseGeneration: command.leaseGeneration,
      outcome: 'failed',
      error: {
        code: 'application_native_dispatch_required',
        message: 'Application tools require their original native dispatch.'
      }
    })
  };
  private describe(id: string): ToolCapability | null {
    const row = this.registrations.get(id);
    if (this.closed || !row) return null;
    return {
      ...this.metadata(row.source),
      run: async () => {
        throw new Error('application_native_dispatch_required');
      }
    };
  }
  refresh(): Promise<void> {
    if (this.closed) return Promise.reject(new Error('application_execution_closed'));
    if (!this.refreshFlight)
      this.refreshFlight = this.sync().finally(() => {
        this.refreshFlight = undefined;
      });
    return this.refreshFlight;
  }
  private async sync() {
    const owner = await this.options.owner();
    const desired = new Map<string, Source>();
    const history: SystemCapability[] = [];
    if (owner) {
      for (const installation of await this.options.applications.installations.list(owner.owner)) {
        for (const cap of await this.options.applications.permissionCapabilities(
          owner.owner,
          installation.id
        )) {
          history.push({
            id: `app.${cap.id}`,
            capability: `app.${cap.id}`,
            title: cap.title,
            description: cap.description,
            domain: '应用',
            tenantId: owner.tenantId,
            schema: cap.inputSchema ?? {},
            sideEffect: 'external-unknown',
            registered: false
          });
        }
        if (installation.desiredState !== 'enabled') continue;
        let sources;
        try {
          sources = await this.options.applications.resolveCapabilities(
            owner.owner,
            installation.id
          );
        } catch {
          continue;
        } // A failed component is withdrawn from executable discovery.
        for (const source of sources) {
          if (
            !source ||
            !['action', 'resource'].includes(source.capability.kind) ||
            !source.capability.inputSchema
          )
            continue;
          const driver = source.version.definition.components.find(
            (component) => component.key === source.binding.componentKey
          )?.driver;
          if (driver === 'mcp' ? !this.options.mcp : !this.options.host.resolve(source)) continue;
          desired.set(`app.${source.capability.id}`, source);
        }
      }
    }
    if (this.closed) return;
    this.history = history;
    for (const [id, row] of this.registrations) {
      if (executionValueDigest(desired.get(id)) === executionValueDigest(row.source)) continue;
      row.dispose();
      this.registrations.delete(id);
    }
    if (!owner) return;
    for (const [id, source] of desired) {
      if (this.registrations.has(id)) continue;
      const definition = this.definition(source, owner.tenantId);
      const dispose = this.options.register([definition]);
      this.registrations.set(id, { source, definition, dispose });
    }
  }
  metadata(source: Source) {
    const host = this.options.host.resolve(source);
    if (
      !host &&
      (!this.options.mcp ||
        source.version.definition.components.find(
          (component) => component.key === source.binding.componentKey
        )?.driver !== 'mcp')
    )
      throw new Error('application_capability_unavailable');
    const metadata = ApplicationSessionAuthority.capability(
      source,
      host?.sideEffect ?? 'external-unknown'
    );
    const timeout = this.options.mcp?.executionTimeoutMs(
      source.installation.id,
      source.binding.componentKey
    );
    if (timeout) Object.assign(metadata, { executionTimeoutMs: timeout });
    return host && host.description !== source.capability.description
      ? { ...metadata, description: `${metadata.description}\n${host.description}` }
      : metadata;
  }
  private definition(source: Source, tenantId: string): ToolDefinition {
    const metadata = this.metadata(source);
    const runFor = createSqliteLedgerNativeRunResolver(this.options.database, this.options.runs);
    return {
      name: metadata.id,
      ...(metadata.executionTimeoutMs ? { timeoutMs: metadata.executionTimeoutMs } : {}),
      description: metadata.description ?? source.capability.description,
      display: {
        provider: source.version.definition.meta.name,
        operation: source.capability.title
      },
      capabilityProvider: {
        id: source.installation.appId,
        name: source.version.definition.meta.name,
        kind: 'application'
      },
      catalogScope: { tenantId },
      executionPin: { capability: metadata.id },
      sideEffect: metadata.sideEffect,
      parameters: structuredClone(source.capability.inputSchema!),
      output: {
        schema: { type: 'object' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
      },
      execute: async (args, execution) => {
        const signal = AbortSignal.any([this.stop.signal, execution.signal]);
        const reference = nativeToolDispatchOf(execution);
        if (!reference || reference.callId !== `tool:${execution.callId}`)
          throw new Error('application_native_dispatch_required');
        const run = await runFor({ runtimeSessionId: execution.agent?.id ?? null, signal });
        const job = this.invoke(
          run,
          metadata.id,
          args as Record<string, unknown>,
          reference,
          signal
        );
        this.jobs.add(job);
        try {
          return await job;
        } finally {
          this.jobs.delete(job);
        }
      }
    };
  }
  private async verify(invocation: InvocationContext, proof: Active) {
    proof.signal.throwIfAborted();
    if (this.closed) throw new Error('application_execution_closed');
    const run = await this.options.runs.getRun(proof.reference.runId);
    const row = this.registrations.get(proof.capability);
    const tool = run?.binding?.tools.find((entry) => entry.capability === proof.capability);
    if (
      !run?.binding ||
      !isBindingIntact(run.binding) ||
      !row ||
      !tool?.application ||
      run.id !== invocation.runId ||
      run.leaseGeneration !== invocation.generation ||
      proof.reference.callId !== invocation.callId ||
      proof.reference.attemptId !== invocation.attemptId ||
      proof.reference.bindingDigest !== run.binding.closureDigest ||
      run.binding.closureDigest !== invocation.bindingDigest ||
      executionValueDigest(
        invocationOf(
          {
            run,
            call: { id: proof.reference.callId },
            command: { capabilityId: proof.capability }
          },
          { id: proof.reference.attemptId, generation: proof.reference.generation }
        )
      ) !== executionValueDigest(invocation)
    )
      throw new Error('application_dispatch_invalid');
    const observation = await this.options.runs.readNativeToolDispatch(proof.reference);
    if (
      !observation ||
      observation.capabilityId !== proof.capability ||
      observation.capabilityVersion !== tool.capabilityVersion ||
      observation.sideEffect !== row.definition.sideEffect ||
      observation.schemaDigest !==
        `sha256:${createHash('sha256').update(JSON.stringify(row.definition.parameters)).digest('hex')}` ||
      executionValueDigest(observation.arguments) !== proof.argumentsDigest ||
      !(await this.options.runs.revalidateSessionRun(run.id)).ok
    )
      throw new Error('application_dispatch_invalid');
    await this.options.sessions.revalidate(run.binding.principal, tool);
    await this.options.permissions.assertCall(
      run,
      proof.capability,
      observation.arguments,
      proof.reference.callId.slice(5)
    );
    // Policy resolution may await. The same original writer must still own this call.
    if (!(await this.options.runs.readNativeToolDispatch(proof.reference)))
      throw new Error('application_dispatch_stale');
    proof.signal.throwIfAborted();
    return { run, tool };
  }
  readonly authorizeInvocation: NonNullable<
    ConstructorParameters<typeof ApplicationMcpRuntime>[0]['authorizeInvocation']
  > = async ({ invocation, reference, toolName, signal }) => {
    signal.throwIfAborted();
    const proof = this.active.get(executionValueDigest(invocation));
    if (
      !proof ||
      proof.signal.aborted ||
      executionValueDigest(invocation.tool?.application) !== executionValueDigest(reference) ||
      invocation.tool?.operations[0] !== toolName
    )
      return false;
    await this.verify(invocation, proof);
    return true;
  };
  /** Re-enter the original dispatch's commit fences from a host socket callback. */
  async withInvocationGuard<T>(invocation: InvocationContext, work: () => Promise<T>): Promise<T> {
    const proof = this.active.get(executionValueDigest(invocation));
    if (!proof) throw new Error('application_dispatch_invalid');
    const { run, tool } = await this.verify(invocation, proof);
    const guards = await this.options.runs.nativeUseGuards(proof.reference);
    const applicationGuards = await this.options.sessions.commitGuards(run.binding!.principal, [
      tool
    ]);
    return this.options.database.withCommitGuard([...guards, ...applicationGuards], async () => {
      // Each callback keeps the original native writer and app predicates.
      // Avoid nesting the full installation resolver repeatedly around each
      // individual read. External authority is still checked on both sides.
      const result = await work();
      await this.verify(invocation, proof);
      return result;
    });
  }
  private async invoke(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>,
    reference: NativeToolDispatchReference,
    signal: AbortSignal
  ) {
    if (
      reference.runId !== run.id ||
      reference.bindingDigest !== run.binding?.closureDigest ||
      reference.generation !== run.leaseGeneration
    )
      throw new Error('application_dispatch_invalid');
    const invocation = invocationOf(
      { run, call: { id: reference.callId }, command: { capabilityId: capability } },
      { id: reference.attemptId, generation: reference.generation }
    );
    const identity = executionValueDigest(invocation);
    if (this.active.has(identity)) throw new Error('application_dispatch_already_active');
    const proof: Active = {
      reference: structuredClone(reference),
      capability,
      argumentsDigest: executionValueDigest(args),
      signal
    };
    this.active.set(identity, proof);
    let unsettledExternalCall = false;
    try {
      const { run: current, tool } = await this.verify(invocation, proof);
      const guards = await this.options.runs.nativeUseGuards(reference);
      return await this.options.database.withCommitGuard(guards, () =>
        this.options.sessions.withCommitGuard(current.binding!.principal, [tool], async () => {
          const source = this.registrations.get(capability)?.source;
          const host = source && this.options.host.resolve(source);
          if (host) {
            const value = await host.execute({
              run: current,
              reference,
              application: tool.application!,
              args: structuredClone(args),
              signal
            });
            unsettledExternalCall = host.sideEffect !== 'none';
            return value;
          }
          if (!this.options.mcp) throw new Error('application_capability_unavailable');
          unsettledExternalCall = true;
          const outcome = await this.options.mcp.call({
            invocation,
            toolName: tool.operations[0]!,
            arguments: args,
            signal
          });
          unsettledExternalCall = ['succeeded', 'tool-error', 'unknown'].includes(
            outcome.record.state
          );
          // The durable MCP refusal proves tools/call was never sent. A typed
          // Harness error preserves that fact through native result normalization.
          if (outcome.record.state === 'refused')
            throw new HarnessError(
              `mcp_refused:${outcome.record.failure ?? 'refused'}`,
              'DISPATCH_REFUSED'
            );
          const value = mapMcpOutcome(outcome);
          if (outcome.record.state === 'unknown')
            throw Object.assign(new Error('external side effect state unknown'), {
              code: 'EXTERNAL_UNKNOWN',
              detail: value
            });
          if (outcome.record.state !== 'succeeded')
            throw Object.assign(new Error(outcome.record.failure ?? 'mcp_tool_error'), {
              code: 'MCP_TOOL_FAILED',
              detail: value
            });
          return value;
        })
      );
    } catch (cause) {
      if (
        unsettledExternalCall &&
        !(
          cause instanceof Error &&
          'code' in cause &&
          ['EXTERNAL_UNKNOWN', 'MCP_TOOL_FAILED'].includes(String(cause.code))
        )
      )
        throw Object.assign(
          new Error('Application call outcome could not be committed', { cause }),
          { code: 'EXTERNAL_UNKNOWN' }
        );
      throw cause;
    } finally {
      this.active.delete(identity);
    }
  }
  async close() {
    this.closed = true;
    this.stop.abort(new Error('application_execution_closed'));
    await this.refreshFlight?.catch(() => undefined);
    await Promise.allSettled([...this.jobs]);
    for (const row of this.registrations.values()) row.dispose();
    this.registrations.clear();
  }
}
