import { capabilityDisplay } from './capability-presentation.js';
import type { BuiltinToolContribution } from '@keeco/plugins/builtin';
import { createCoreToolContributions, mountBuiltinToolOwners } from '@keeco/plugins/composition';
import type { CapabilityPermissions } from './capability-permissions.js';
import {
  defineNativeToolDefinitions,
  type NativeRunResolver
} from './harness/native-tool-bridge.js';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import { callBuiltinMcp } from './builtin-mcp.js';
import type { IntentRouterService } from '@keeco/intent-router';
import { h2hAllows, type H2hService } from '@keeco/h2h';
import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import type { ExecutionCommand, ExecutionReceipt } from '@keeco/contracts';
import type {
  SessionDelegation,
  SessionResources,
  SessionTitles
} from '@keeco/plugins/builtin/sessions';

import type { GenuiService } from '@keeco/plugins/builtin/interactions';

export interface NativeSessionCapabilities {
  goalCompletionPreflight?: ReturnType<
    typeof import('./goal-completion-preflight.js').createGoalCompletionPreflight
  >;
  meetingEvidence?: NonNullable<
    import('@keeco/plugins/builtin/sessions').SessionRuntimeHost['meetingEvidence']
  >;
  management?: import('@keeco/plugins/builtin/work-management').WorkManagement;
  h2h?: H2hService;
  intentRouter?: IntentRouterService;
  automations?: ReturnType<
    typeof import('@keeco/plugins/builtin/automation').createSessionAutomationTools
  >;
  media?: ReturnType<typeof import('./session-model-operations.js').createSessionMediaOperations>;
  embeddings?: (
    run: RunRecord,
    model: string,
    request: import('@keeco/model-gateway').EmbeddingRequest
  ) => Promise<import('@keeco/model-gateway').EmbeddingResponse>;
  attachments?: ReturnType<
    typeof import('./session-attachment-reader.js').createSessionAttachmentReader
  >;
  delegations: SessionDelegation;
  resources: SessionResources;
  genui: GenuiService;
  titles?: Pick<SessionTitles, 'rename'>;
  evidence?: Pick<import('./session-evidence.js').SessionEvidenceReader, 'read'>;
  officeRunEvidence?: import('./run-evidence.js').RunEvidenceAuthorizer;
  /** Project materials/search; absent = the tools fail closed with a clear error. */
  projects?: import('./project-tools.js').ProjectToolsAccess;
  /** Project file workspace; absent = the file tools fail closed. */
  projectFiles?: import('./project-file-tools.js').ProjectFileToolsAccess;
  projectProcess?: import('./project-process-tools.js').ProjectProcessToolsAccess;
}
import type {
  ExecutionInstructionProvider,
  ExecutionRuntimeContext,
  ExecutionTarget,
  InvocationContext,
  RunRecord,
  RunStore,
  ToolCapability
} from '@keeco/agent-runtime';
import { toolUserArguments, invocationOf, withModelInvocationOrigin } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import { WebSearchError, type WebSearchService } from '@keeco/plugins/builtin/websearch';
import { coreMemoryRunEvidenceAuthorizer } from './core-memory-evidence.js';
import { authorizeSessionMeetingReceipt } from './session-meeting-evidence.js';
import type { SkillsAdmin } from '@keeco/plugins/builtin/skills';
import type { AgentMemoryContexts, AgentMemorySource } from '@keeco/plugins/builtin/memory';
import type { MemoryCommands } from '@keeco/plugins/builtin/memory';

export interface NativeAgentToolOptions {
  /** Trusted plugin contributions. They retain the ordinary sealed dispatch,
   * approval and Session authorization checks; no direct model execution. */
  contributions?: readonly NativeAgentToolContribution[];
  /** Host composition selects only core tools whose dependencies are mounted. */
  coreToolIds?: readonly string[];
  permissions?: CapabilityPermissions;
  /** Neutral write port, lazily resolved like `memory`; never the engine or pool. */
  memoryCommands?: () => MemoryCommands | null;
  store: RunStore;
  memory?: () => AgentMemorySource | null;
  memoryContexts?: AgentMemoryContexts;
  web?: () => Pick<WebSearchService, 'search' | 'fetch'> | null;
  instructions?: () => ExecutionInstructionProvider | null;
  skillsAdmin?: () => SkillsAdmin | null;
  skillSession?: (run: RunRecord) => Promise<string | null>;
  session?: () => NativeSessionCapabilities | null;
}

export type NativeAgentToolContribution = BuiltinToolContribution;

type Tool = NativeAgentToolContribution;

function nativeToolFailure(error: unknown): { code: string; message: string } {
  if (error instanceof Error && 'code' in error && error.code === 'EXTERNAL_UNKNOWN')
    return { code: 'EXTERNAL_UNKNOWN', message: error.message };
  if (error instanceof WebSearchError) return { code: error.code, message: error.message };
  if (error instanceof z.ZodError) {
    const violations = error.issues.map((issue) => {
      const path =
        issue.path.length > 0 ? issue.path.map((part) => String(part)).join('.') : 'arguments';
      return `"${path}" ${issue.message}`;
    });
    return {
      code: 'invalid_tool_input',
      message: `invalid arguments: ${violations.join('; ')}. Supply correct parameters before retrying.`
    };
  }
  return {
    code: 'native_tool_failed',
    message: error instanceof Error ? error.message : 'Native tool failed'
  };
}

/** Model-facing domain tools. Identity, permissions, results and retries remain ledger-owned. */
export class NativeAgentTools implements ExecutionTarget {
  readonly id = 'native-agent-tools';
  readonly kind = 'local-trusted';
  readonly trusted = true;
  private tools: readonly Tool[];
  private contributionsBound = false;
  private dispatchStarted = false;
  private closed = false;
  private permissions: CapabilityPermissions | undefined;
  private sessionOwners: (() => NativeSessionCapabilities | null) | undefined;
  private readonly controllers = new Set<AbortController>();
  private readonly jobs = new Set<Promise<unknown>>();
  private readonly capabilityRegistrations = new Set<() => void>();
  private readonly registrationsByTool = new Map<Tool, Set<() => void>>();
  private readonly ownerListeners = new Map<Tool, () => void>();
  private ownerContext: Context | undefined;
  private readonly ownerReleases = new Set<() => Promise<void>>();

  /** Host-only preparation; never called after dispatch or capability registration. */
  async mountOwners(context = this.ownerContext): Promise<void> {
    if (!context) return; // Older archived owners do not expose this preparation hook.
    if (this.closed || this.dispatchStarted || this.capabilityRegistrations.size)
      throw new Error('native_tool_owner_already_started');
    this.ownerContext = context;
    const mounted = await mountBuiltinToolOwners(context, this.tools);
    this.ownerReleases.add(mounted.close);
    this.tools = mounted.tools;
    this.watchOwners(this.tools);
  }

  constructor(private readonly options: NativeAgentToolOptions) {
    this.permissions = options.permissions;
    this.contributionsBound = options.contributions !== undefined;
    this.sessionOwners = options.session;
    const store = options.store;
    const sessionOwners = () => this.sessionOwners?.() ?? null;
    this.tools = [
      ...createCoreToolContributions({
        runtime: {
          store,
          catalog: this,
          goalCompletionPreflight: async (run, report, signal) => {
            const validate = this.sessionOwners?.()?.goalCompletionPreflight;
            if (!validate) throw new Error('goal_completion_context_unavailable');
            await validate(run, report, signal);
          },
          officeRunEvidence: () => this.sessionOwners?.()?.officeRunEvidence ?? null,
          meetingEvidence: async (run, evidence, signal) => {
            const read = this.sessionOwners?.()?.meetingEvidence;
            if (!read) throw new Error('meeting_evidence_unavailable');
            await authorizeSessionMeetingReceipt(read, run, evidence, signal);
          },
          memoryEvidence: async (run, evidence, signal) => {
            const memory = options.memory?.();
            if (!memory) throw new Error('core_memory_evidence_unavailable');
            await coreMemoryRunEvidenceAuthorizer(memory, store, options.memoryContexts).authorize(
              run,
              evidence,
              signal
            );
          }
        },
        memory: {
          ...(options.memory ? { memory: options.memory } : {}),
          ...(options.memoryContexts ? { memoryContexts: options.memoryContexts } : {}),
          ...(options.memoryCommands ? { memoryCommands: options.memoryCommands } : {})
        },
        ...(options.web ? { web: { web: options.web } } : {}),
        skills: {
          ...(options.instructions ? { instructions: options.instructions } : {}),
          ...(options.skillsAdmin ? { skillsAdmin: options.skillsAdmin } : {}),
          ...(options.skillSession ? { skillSession: options.skillSession } : {})
        },
        session: sessionOwners
      }).filter((tool) => !options.coreToolIds || options.coreToolIds.includes(tool.id)),
      ...(options.contributions ?? [])
    ];
    if (new Set(this.tools.map((tool) => tool.id)).size !== this.tools.length)
      throw new Error('native_tool_contribution_conflict');
    this.watchOwners(this.tools);
  }

  private watchOwners(tools: readonly Tool[]): void {
    for (const tool of tools) {
      if (!tool.lifecycle || this.ownerListeners.has(tool)) continue;
      this.ownerListeners.set(
        tool,
        tool.lifecycle.onDispose(() => {
          this.tools = this.tools.filter((entry) => entry !== tool);
          for (const retract of [...(this.registrationsByTool.get(tool) ?? [])]) retract();
          this.registrationsByTool.delete(tool);
        })
      );
    }
  }

  get capabilities(): string[] {
    return this.closed ? [] : this.tools.map((tool) => tool.id);
  }
  /** Owner preparation only: bind plugin tools before sealing run inventory. */
  bindContributions(contributions: readonly NativeAgentToolContribution[]): void {
    if (this.closed || this.contributionsBound || this.dispatchStarted)
      throw new Error('native_tool_contributions_already_bound');
    const next = [...this.tools, ...contributions];
    if (new Set(next.map((tool) => tool.id)).size !== next.length)
      throw new Error('native_tool_contribution_conflict');
    this.tools = next;
    this.watchOwners(contributions);
    this.contributionsBound = true;
  }
  bindPermissions(permissions: CapabilityPermissions): void {
    if (this.dispatchStarted || this.closed) throw new Error('native_tool_owner_already_started');
    this.permissions = permissions;
  }

  private async assertResourcePolicy(run: RunRecord, id: string, args: Record<string, unknown>) {
    if (
      this.permissions &&
      run.input.principal?.subject.kind === 'user' &&
      !(await this.permissions.offer(run, id, args))
    )
      throw new Error('capability_resource_policy_denied');
  }
  /** Trusted composition seam; never exposed to model arguments or HTTP. */
  bindSessionCapabilities(resolve: () => NativeSessionCapabilities | null): void {
    if (this.closed || this.sessionOwners) throw new Error('session_tool_owner_already_bound');
    this.sessionOwners = resolve;
  }
  canExecute(id: string): boolean {
    return !this.closed && this.tools.some((tool) => tool.id === id);
  }
  async filterDiscoverable(run: RunRecord, ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (!this.permissions || run.input.principal?.subject.kind !== 'user') return new Set(ids);
    return this.permissions.discoverable(run, ids);
  }
  describeCapability(id: string): ToolCapability | null {
    const tool = this.closed ? undefined : this.tools.find((tool) => tool.id === id);
    return tool
      ? {
          id,
          ...(capabilityDisplay(tool.id, tool.display, tool.description)
            ? { display: capabilityDisplay(tool.id, tool.display, tool.description)! }
            : {}),
          version: '1.0.0',
          sideEffect: tool.sideEffect ?? 'none',
          description: tool.description,
          inputSchema: z.toJSONSchema(tool.schema, { io: 'input' }),
          ...(tool.executionTimeoutMs !== undefined
            ? { executionTimeoutMs: tool.executionTimeoutMs }
            : {}),
          async run() {
            throw new Error('Native tools require sealed dispatch');
          }
        }
      : null;
  }
  async close(): Promise<void> {
    this.closed = true;
    for (const remove of this.ownerListeners.values()) remove();
    this.ownerListeners.clear();
    const failures: unknown[] = [];
    for (const dispose of [...this.capabilityRegistrations]) {
      try {
        dispose();
      } catch (error) {
        failures.push(error);
      }
    }
    for (const controller of this.controllers)
      controller.abort(new Error('Native tool owner closed'));
    await Promise.allSettled([...this.jobs]);
    for (const release of this.ownerReleases) {
      try {
        await release();
      } catch (error) {
        failures.push(error);
      }
    }
    this.ownerReleases.clear();
    if (failures.length)
      throw new AggregateError(failures, 'native_tool_registration_cleanup_failed');
  }

  /** Business handlers and their advertised tools have the same owner.
   * Unmounting this plugin retracts discovery as well as refusing execution. */
  registerCapabilities(input: {
    register: (definitions: readonly ToolDefinition[]) => () => void;
    runFor: NativeRunResolver;
  }): () => void {
    if (this.closed) throw new Error('native_tool_owner_closed');
    const handles: (() => void)[] = [];
    const dispose = () => {
      const errors: unknown[] = [];
      for (const retract of handles.splice(0)) {
        try {
          retract();
        } catch (error) {
          errors.push(error);
        }
      }
      this.capabilityRegistrations.delete(dispose);
      if (errors.length)
        throw new AggregateError(errors, 'native_tool_registration_cleanup_failed');
    };
    const specs = new Map(this.toolSpecs().map((spec) => [spec.id, spec]));
    try {
      for (const tool of this.tools) {
        const retract = input.register(
          defineNativeToolDefinitions({
            specs: [specs.get(tool.id)!],
            invoke: (id, args, run, signal, dispatch) =>
              this.invokeTool(id, args, run, signal, dispatch),
            runFor: input.runFor
          })
        );
        const entries = this.registrationsByTool.get(tool) ?? new Set<() => void>();
        let active = true;
        const release = () => {
          if (!active) return;
          active = false;
          entries.delete(release);
          if (!entries.size) this.registrationsByTool.delete(tool);
          retract();
        };
        entries.add(release);
        this.registrationsByTool.set(tool, entries);
        handles.push(release);
      }
    } catch (error) {
      dispose();
      throw error;
    }
    this.capabilityRegistrations.add(dispose);
    return dispose;
  }

  /**
   * B05 native projection surface: the model-facing tool inventory (id,
   * description, JSON schema, side-effect declaration) without any execution
   * capability — the native bridge turns each spec into a DSH ToolDefinition
   * whose execute path goes back through {@link invokeTool} under a lease.
   */
  toolSpecs(): readonly {
    display?: NativeAgentToolContribution['display'];
    id: string;
    description: string;
    schema: Record<string, unknown>;
    sideEffect: 'none' | 'idempotent' | 'external-unknown';
  }[] {
    return (this.closed ? [] : this.tools).map((tool) => ({
      id: tool.id,
      ...(capabilityDisplay(tool.id, tool.display, tool.description)
        ? { display: capabilityDisplay(tool.id, tool.display, tool.description)! }
        : {}),
      description: tool.description,
      schema: z.toJSONSchema(tool.schema, { io: 'input' }) as Record<string, unknown>,
      sideEffect: tool.sideEffect ?? 'none'
    }));
  }

  /**
   * B05 native bridge entry: run one tool's handler for a resolved RunRecord
   * under the caller's signal. The closed guard applies; the ledger-owned
   * identity, permission and receipt semantics stay with the run facts the
   * caller resolved — this method never fabricates them from arguments.
   */
  async invokeTool(
    id: string,
    input: Record<string, unknown>,
    run: RunRecord,
    signal?: AbortSignal,
    dispatch?: {
      readonly callId: string;
      readonly toolCatalog?: readonly import('@keeco/agent-runtime').ModelToolSpec[];
    }
  ): Promise<Record<string, unknown>> {
    if (this.closed) throw new Error('native_tool_owner_closed');
    this.dispatchStarted = true;
    const tool = this.tools.find((candidate) => candidate.id === id);
    if (!tool) throw new Error(`native_tool_not_found:${id}`);
    const current = await this.options.store.getRun(run.id);
    if (
      !current?.binding ||
      current.status !== 'running' ||
      current.tenantId !== run.tenantId ||
      current.workspaceId !== run.workspaceId ||
      current.binding.closureDigest !== run.binding?.closureDigest ||
      !current.binding.tools.some(
        (entry) => entry.capability === id && entry.capabilityVersion === '1.0.0'
      )
    )
      throw new Error('native_tool_binding_invalid');
    if (current.input.sessionContext) {
      const grant = await this.options.store.revalidateSessionRun?.(current.id);
      if (!grant?.ok) throw new Error('session_authorization_revoked');
    }
    // The harness passes plain schema arguments, not a legacy call envelope.
    // Business fields such as name must survive; the strict schema rejects
    // undeclared metadata. Legacy dispatch strips its own envelope below.
    const arguments_ = tool.schema.parse(input);
    const h2h = this.sessionOwners?.()?.h2h ?? this.options.session?.()?.h2h;
    if (
      h2h &&
      current.input.sessionContext &&
      (await h2h.isSession(current.input.sessionContext.sessionId))
    ) {
      if (!h2hAllows(id)) throw new Error('h2h_task_requires_intent_suggestion');
      if (id === 'memory.write' && arguments_['scope'] !== 'personal')
        throw new Error('h2h_personal_memory_only');
    }
    const controller = new AbortController();
    this.controllers.add(controller);
    const effective = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const job = Promise.resolve().then(async () => {
      effective.throwIfAborted();
      await this.assertResourcePolicy(current, id, arguments_);
      const callId = dispatch?.callId ?? newEntityId();
      const origin = invocationOf(
        { run: current, call: { id: callId }, command: { capabilityId: id } },
        { id: `tool:${current.id}:${callId}`, generation: current.leaseGeneration }
      );
      const result = await withModelInvocationOrigin(origin, () =>
        callBuiltinMcp(
          tool,
          arguments_,
          (_id, args, signal) => tool.run(args, current, signal, dispatch),
          effective
        )
      );
      await this.assertResourcePolicy(current, id, arguments_);
      return result;
    });
    this.jobs.add(job);
    try {
      return await job;
    } finally {
      this.controllers.delete(controller);
      this.jobs.delete(job);
    }
  }

  execute(command: ExecutionCommand, runtime?: ExecutionRuntimeContext): Promise<ExecutionReceipt> {
    this.dispatchStarted = true;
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
    try {
      runtime?.signal?.throwIfAborted();
      const tool = this.closed
        ? undefined
        : this.tools.find((tool) => tool.id === command.capabilityId);
      if (!tool || command.capabilityVersion !== '1.0.0')
        throw new Error('native_tool_unavailable');
      const invocation = command.input['invocation'] as InvocationContext | undefined;
      if (
        !invocation ||
        invocation.callId !== command.callId ||
        invocation.attemptId !== command.attemptId ||
        invocation.generation !== command.leaseGeneration
      )
        throw new Error('native_tool_invocation_invalid');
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
        throw new Error('native_tool_binding_invalid');
      if (
        run.input.sessionContext &&
        !(await this.options.store.revalidateSessionRun?.(run.id))?.ok
      )
        throw new Error('session_authorization_revoked');
      const call = (await this.options.store.listCalls(run.id, ['dispatched'])).find(
        (entry) =>
          entry.id === command.callId &&
          entry.capabilityId === command.capabilityId &&
          entry.generation === command.leaseGeneration
      );
      if (!call) throw new Error('native_tool_call_invalid');
      // Arguments come from the committed call, not a caller-supplied invocation envelope.
      const input = tool.schema.parse(toolUserArguments(call.input));
      await this.assertResourcePolicy(run, tool.id, input);
      const output = await withModelInvocationOrigin(
        invocationOf(
          { run, call, command },
          { id: command.attemptId, generation: command.leaseGeneration }
        ),
        () =>
          callBuiltinMcp(
            tool,
            input,
            (_id, args, signal) =>
              tool.run(args, run, signal, {
                callId: command.callId,
                ...(runtime?.toolCatalog ? { toolCatalog: runtime.toolCatalog } : {})
              }),
            runtime?.signal
          )
      );
      runtime?.signal?.throwIfAborted();
      await this.assertResourcePolicy(run, tool.id, input);
      return {
        ...base,
        outcome: 'succeeded',
        output,
        effectReport: { sideEffect: tool.sideEffect ?? 'none', completed: true }
      };
    } catch (error) {
      const failure = nativeToolFailure(error);
      return {
        ...base,
        outcome: failure.code === 'EXTERNAL_UNKNOWN' ? 'external-unknown' : 'failed',
        error: failure,
        effectReport: {
          sideEffect: failure.code === 'EXTERNAL_UNKNOWN' ? 'external-unknown' : 'none',
          completed: false
        }
      };
    }
  }
}

declare module '@keeco/cordis' {
  interface Context {
    nativeAgentTools: NativeAgentToolHost;
  }
}
export class NativeAgentToolHost extends Service {
  readonly target: NativeAgentTools;
  constructor(ctx: Context, options: NativeAgentToolOptions) {
    super(ctx, 'nativeAgentTools');
    this.target = new NativeAgentTools(options);
  }
}
export function createNativeAgentToolsPlugin(options: NativeAgentToolOptions): Plugin.Object {
  return {
    name: 'keeco-native-agent-tools',
    async apply(ctx) {
      const host = new NativeAgentToolHost(ctx, options);
      ctx.effect(() => () => host.target.close(), 'native-agent-tools');
      await host.target.mountOwners(ctx);
    }
  };
}
