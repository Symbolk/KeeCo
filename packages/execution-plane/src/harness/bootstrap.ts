import { capabilityPlugins, type CapabilityPlugin } from '../capability-plugins.js';
import type { ToolRuntime } from '@keeco/harness/runtime/tools';
import { SystemCapabilityCatalog } from '../system-capability-catalog.js';
import { awaitScheduling, type FairScheduler } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
/**
 * Unified entry bootstrap (handoff B01; §27 R02/R05).
 *
 * Every process role — API, Worker, CLI, ACP — assembles its execution
 * targets and its DSH host through this module. `assembleExecutionTargets`
 * is the one canonical order, and `HarnessBootstrap` is the one owner of the
 * HarnessHost generations a process mounts.
 *
 * R02: process-level contributions (governed routes, native tools, context
 * entries) queue with an explicit queued/applied/disposed state — never a
 * truthy no-op placeholder. Mount applies every still-valid queued
 * contribution exactly once; a pre-mount cancel removes it from the queue, a
 * post-mount cancel retracts the applied registration; a failed mount
 * reverse-retracts only what it applied and leaves the remaining intents
 * queued for the next mount.
 *
 * R05: a role host may carry one generation per installation plus the
 * process default composition. A second installation mounting never fails
 * with "already mounted"; disabling one installation releases only its own
 * generation and clears exactly that pointer.
 */

import {
  HarnessHost,
  type ExecutionLease,
  type GenerationSnapshot,
  type GenerationSpec,
  type HarnessGeneration,
  type DecisionProvider,
  type HostDrainResult
} from '@keeco/harness';
import type { ModuleResolver } from '@keeco/harness';
import type { EntryOptions } from '@keeco/cordis-plugin-loader';
import type { Exporter, Plugin } from '@keeco/cordis';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import { LlmRuntime, type AdapterRegistrationHandle } from '@keeco/harness/runtime/models';
import type { ModelClient, ExecutionTarget } from '@keeco/agent-runtime';
import { LocalTrustedTarget } from '@keeco/agent-runtime';
import { builtinTestCapabilities } from '@keeco/agent-runtime';
import {
  GovernedLlmAdapter,
  type GovernedInvocationResolver,
  type GovernedHistoryProjection,
  type GovernedRouteInfo
} from './models.js';
import { registerNativeTools as registerNativeToolsOn } from './native-tool-bridge.js';
import { registerGenerationContextEntries, type GenerationContextEntry } from './context.js';

export type {
  GovernedInvocationInput,
  GovernedInvocationResolver,
  GovernedRouteInfo
} from './models.js';

/** Which process role a bootstrap serves; recorded in diagnostics (I-13). */
export type HarnessRole = 'api' | 'worker' | 'cli' | 'acp';

/** Inputs to the one canonical target assembly. */
export interface ExecutionAssemblyInput {
  readonly scheduler?: FairScheduler;
  readonly modelClient: ModelClient;
  /** Native agent-tools target (API mounts it as its own Cordis plugin row). */
  readonly nativeAgentTools?: ExecutionTarget;
  /**
   * Browser-use target (WP07): declares the browser.* capabilities at
   * binding/sealing time AND executes them for legacy-ledger session runs
   * (its execute mirrors NativeAgentTools.executeCommand). Composed only
   * where the browser plane is mounted.
   */
  readonly browserToolTarget?: ExecutionTarget;
  /**
   * Computer-use target (WP08): declares the computer.* capabilities at
   * binding/sealing time AND executes them for legacy-ledger session runs.
   * Composed only where the pinned driver verified and the interaction
   * planes are mounted (the composition root gates target, session face and
   * plugin on one condition so the face never seals unservable tools).
   */
  readonly computerToolTarget?: ExecutionTarget;
  /** Plugin-platform target (`createPluginTarget(...)`). */
  readonly pluginTarget?: ExecutionTarget;
  /**
   * T4 workflow sub-task target (`WorkflowTaskTarget`) — admits the
   * `workflow.task` capability on agent runs whose binding seals a workflow
   * pin. Lazily bound to the workflow runtime (sub-task port + pump wake)
   * because the runtime is composed after the target in both entrypoints.
   */
  readonly workflowTaskTarget?: ExecutionTarget;
  /**
   * T6 connector authorization target (`ConnectorToolTarget`) — admits every
   * `connector.<id>.<op>` capability the composed adapter catalog declares.
   * Lazily bound to the credential seam's authorization service because the
   * composition order differs per entrypoint; absence fails closed.
   */
  readonly connectorTarget?: ExecutionTarget;
  readonly collaborationOfficeTarget?: ExecutionTarget | null;
  readonly sandbox?: ExecutionTarget | null;
  /** Verified first-party targets from a publication's module table. */
  readonly publishedTargets?: readonly ExecutionTarget[];
}

/**
 * The canonical execution-target order every entry shares (B01): model
 * routing first through the local trusted target, native tools, the
 * plugin-platform target, the workflow sub-task target, collaboration
 * office, sandbox, then publication targets — each validated distinct,
 * trusted, and non-model-routing so a published target can never shadow
 * the governed model path.
 *
 * R10.5: this factory being the ONE construction site of
 * `LocalTrustedTarget` is consolidation of assembly, NOT retirement of the
 * execution authority — the target it builds still serves the legacy
 * ledger loop's explicitly-legacy runs (see the authority record in
 * agent-runtime's target.ts). It retires when the legacy loop does.
 */
export function assembleExecutionTargets(input: ExecutionAssemblyInput): ExecutionTarget[] {
  const targets: ExecutionTarget[] = [
    new LocalTrustedTarget(input.modelClient, builtinTestCapabilities()),
    ...(input.nativeAgentTools ? [input.nativeAgentTools] : []),
    ...(input.browserToolTarget ? [input.browserToolTarget] : []),
    ...(input.computerToolTarget ? [input.computerToolTarget] : []),
    ...(input.pluginTarget ? [input.pluginTarget] : []),
    ...(input.workflowTaskTarget ? [input.workflowTaskTarget] : []),
    ...(input.connectorTarget ? [input.connectorTarget] : []),
    ...(input.collaborationOfficeTarget ? [input.collaborationOfficeTarget] : []),
    ...(input.sandbox ? [input.sandbox] : [])
  ];
  for (const target of input.publishedTargets ?? []) {
    if (
      target.kind !== 'local-trusted' ||
      !target.trusted ||
      !target.id.trim() ||
      target.canExecute('model.generate') ||
      targets.some((mounted) => mounted.id === target.id)
    )
      throw new Error(`Published execution target ${target.id} is not a distinct trusted target`);
    targets.push(target);
  }
  if (!input.scheduler) return targets;
  const scheduler = input.scheduler;
  return targets.map(
    (target) =>
      new Proxy(target, {
        get(owner, property) {
          if (property !== 'execute') {
            const value = Reflect.get(owner, property, owner);
            return typeof value === 'function' ? value.bind(owner) : value;
          }
          return async (...[command, runtime]: Parameters<ExecutionTarget['execute']>) => {
            // Models have provider admission; workflow.task is an orchestrator waiting
            // for children and must not occupy their physical execution slots.
            if (
              command.capabilityId === 'model.generate' ||
              command.capabilityId === 'workflow.task'
            )
              return owner.execute(command, runtime);
            let release: (() => Promise<void>) | undefined;
            try {
              release = await awaitScheduling(
                scheduler,
                {
                  id: newEntityId(),
                  requestId: command.attemptId,
                  resource: 'tool-dispatch',
                  actor: String(
                    (
                      command.input['invocation'] as
                        { principal?: { subjectId?: string } } | undefined
                    )?.principal?.subjectId ?? command.authorization.subject
                  ),
                  limit: 32,
                  actorLimit: 4
                },
                runtime?.signal
              );
            } catch {
              return {
                attemptId: command.attemptId,
                leaseGeneration: command.leaseGeneration,
                outcome: 'failed',
                error: {
                  code: 'resource_dispatch_capacity_exceeded',
                  message: 'Tool dispatch capacity unavailable'
                }
              };
            }
            let receipt: Awaited<ReturnType<ExecutionTarget['execute']>>;
            try {
              receipt = await owner.execute(command, runtime);
            } catch (error) {
              // 2026-10-15 rerun-15-07 lesson: an aborted or timed-out attempt
              // rejects here, and nothing ever reaps an 'active' dispatch row
              // whose owner threw — each abandoned attempt leaked one actor
              // slot until actorLimit (4) wedged the actor for good. The
              // harness has already abandoned this attempt and re-dispatch
              // enqueues with fresh ids, so retention prevents nothing; release.
              // Returned 'external-unknown' receipts still retain capacity.
              await release();
              throw error;
            }
            // Unknown external work retains capacity, including thrown transports.
            if (receipt.outcome !== 'external-unknown') await release();
            return receipt;
          };
        }
      })
  );
}

/** What one entry mounts onto its host generation. */
export interface HarnessMountRequest {
  readonly role: HarnessRole;
  readonly publicationId: string;
  readonly entries: readonly EntryOptions[];
  readonly moduleResolver: ModuleResolver;
  readonly ownerId: string;
  /**
   * R05: which installation this generation serves. Omitted for the
   * process-default composition. Each key holds at most one live
   * generation; a re-mount after release is a legitimate new candidate.
   */
  readonly installationId?: string;
  readonly spec?: Partial<Omit<GenerationSpec, 'publicationId' | 'entries' | 'moduleResolver'>>;
}

/**
 * One governed provider route this entry serves through its generation. When
 * `resolveInvocation` is present it is the ONLY identity source for dispatch
 * through these routes (R03.1): calls it cannot bind refuse, so the governed
 * client never falls back to a default model or fallback principal. Routes
 * deliberately serving ad-hoc (non-Run) surfaces register without a resolver
 * and own an explicit controlled principal policy at the entry instead.
 */
export interface GovernedRouteRegistration {
  readonly routes: Readonly<Record<string, GovernedRouteInfo>>;
  readonly clientFor: (route: string) => ModelClient;
  readonly resolveInvocation?: GovernedInvocationResolver;
  readonly historyProjection?: GovernedHistoryProjection;
}

/**
 * R02 registration state: whether a contribution is registered is explicit
 * state, never inferred from a disposer's truthiness.
 */
interface PendingRegistration<C> {
  readonly contribution: C;
  state: 'queued' | 'applied' | 'disposed';
  handle?: () => void;
}

/**
 * P08/C12: the slot discipline behind one generation snapshot — which
 * resource key of this bootstrap holds it. `kind` is the key family:
 * 'default' (the process composition), 'installation' (the serving
 * generation of one installation), 'candidate' (prepared under its own key,
 * not yet durably committed), 'retiring' (displaced by a committed switch,
 * keeping accepted in-flight work until release). Absent slot = the snapshot
 * is no longer held under any bootstrap key (transient during release) —
 * never fabricated.
 */
export interface GenerationSlotFact {
  readonly kind: 'default' | 'installation' | 'candidate' | 'retiring';
  readonly installationId?: string;
  readonly candidateId?: string;
}

/** A host generation fact plus the bootstrap slot that holds it (P08/C12). */
export type SlottedGenerationSnapshot = GenerationSnapshot & {
  readonly slot?: GenerationSlotFact;
};

/**
 * The per-process owner of the unified host. Construction is cheap; `mount`
 * prepares AND activates the generation; `close` drains, releases, and is
 * idempotent. The bootstrap never exposes its generation's Context outside
 * the bridges (C04.9) — callers receive ports and snapshots only.
 */
export class HarnessBootstrap {
  readonly host: HarnessHost;
  readonly role: HarnessRole;
  readonly ownerId: string;
  /** R05: generations by owner key — the process default plus installations. */
  private readonly generations = new Map<string, HarnessGeneration>();
  /**
   * P07: displaced live generations awaiting their release — a predecessor
   * the committed switch replaced. They keep serving their accepted
   * in-flight work until releaseGeneration drains and releases them; a
   * failed release keeps the entry reachable for diagnostics and retry.
   */
  private readonly retiring = new Map<string, HarnessGeneration>();
  private adapterHandles: (() => void)[] = [];
  private pendingRoutes: PendingRegistration<GovernedRouteRegistration>[] = [];
  /** The applied catalog route set (B04 hot-update swaps this atomically). */
  private catalogRoutes: {
    registration: GovernedRouteRegistration;
    dispose?: AdapterRegistrationHandle;
  } | null = null;
  private pendingDecisionProviders: PendingRegistration<DecisionProvider>[] = [];
  private pendingNativeTools: PendingRegistration<readonly ToolDefinition[]>[] = [];
  private pendingContextEntries: PendingRegistration<readonly GenerationContextEntry[]>[] = [];
  private defaultRuntimeMounted = false;
  private closePromise:
    | Promise<readonly { generationId: string; released: boolean; errors: readonly string[] }[]>
    | undefined;

  constructor(input: {
    readonly role: HarnessRole;
    readonly ownerId: string;
    readonly logExporter?: Exporter;
    /**
     * F01 (§28.2): the production session-persistence backend threaded into
     * EVERY generation this process mounts — the process default AND every
     * installation generation share the same pool-backed plugin, so the API,
     * the published worker, and ACP assemblies all persist and resume through
     * the SAME durable backend. Omitted only in the explicit no-database dev
     * mode, where bridged runs then refuse (F01.3) instead of silently
     * losing session history.
     */
    readonly sessionPersistence?: Plugin;
  }) {
    this.host = new HarnessHost(input.logExporter);
    this.role = input.role;
    this.ownerId = input.ownerId;
    this.sessionPersistence = input.sessionPersistence;
  }

  private sessionPersistence: Plugin | undefined;
  private installationServices?: (request: HarnessMountRequest) => Promise<readonly Plugin[]>;

  private cleanupRecorder?: (generationId: string, reason: string) => Promise<void>;
  useCleanupRecorder(recorder: (generationId: string, reason: string) => Promise<void>): void {
    this.cleanupRecorder = recorder;
  }
  private async blockedDrain(generationId: string, outcome: string) {
    const reason = `drain:${outcome}; cleanup required`;
    await this.cleanupRecorder?.(generationId, reason);
    return { released: false, errors: [reason] };
  }

  /** Set before recovery. Every installation and candidate receives scoped host adapters. */
  useInstallationServices(
    factory: (request: HarnessMountRequest) => Promise<readonly Plugin[]>
  ): void {
    if (this.installationServices) throw new Error('installation services already configured');
    this.installationServices = factory;
  }

  /** The process-default generation — the one run routing talks to (B08). */
  get activeGeneration(): HarnessGeneration | undefined {
    return this.generations.get('default');
  }

  /**
   * F01.3: whether the process-default generation carries the production
   * session-persistence service — the admission fact run sealing consults
   * (formal persistence mode refuses bridged runs without it). False when no
   * generation is mounted or the backend is absent (no-database dev mode).
   */
  activeSessionPersistence(): boolean {
    const generation = this.activeGeneration;
    return generation !== undefined && generation.hasService('sessionPersistence');
  }

  /**
   * F01 late binding for entries whose database pool is created AFTER this
   * bootstrap (the API's runtime assembles before its storage): attach the
   * production session-persistence backend before the FIRST generation
   * mounts. Refuses once any generation exists — a generation mounted
   * without persistence must never silently gain it afterwards.
   */
  useSessionPersistence(plugin: Plugin): void {
    if (this.generations.size > 0)
      throw new Error(
        `harness bootstrap (${this.role}) already holds mounted generations; the session-persistence backend must be attached before the first mount`
      );
    this.sessionPersistence = plugin;
  }

  /** One installation's live generation, when it holds one (R05). */
  installationGeneration(installationId: string): HarnessGeneration | undefined {
    return this.generations.get(`installation:${installationId}`);
  }

  private mountKey(request: HarnessMountRequest): string {
    return request.installationId !== undefined
      ? `installation:${request.installationId}`
      : 'default';
  }

  private candidateKey(installationId: string, candidateId: string): string {
    return `candidate:${installationId}:${candidateId}`;
  }

  /**
   * P07: prepare and activate a CANDIDATE generation for one installation
   * under its own resource key. The candidate never occupies the
   * installation's live key, so the currently serving generation keeps
   * serving while the candidate prepares — a failed preparation recycles
   * only the candidate (the old instance's release must not happen before
   * the candidate is ready). Activation through the host is the
   * committed-version + local readiness admission check: it refuses a
   * candidate that is not ready or whose publication no longer matches the
   * durable head. Idempotent per (installation, candidateId) for the SAME
   * publication; a different publication under the same candidate key is a
   * different intent and refuses.
   */
  async mountCandidate(
    request: HarnessMountRequest & { readonly candidateId: string }
  ): Promise<HarnessGeneration> {
    if (request.installationId === undefined)
      throw new Error(
        `harness bootstrap (${this.role}) candidate mounts require an installationId; the process-default composition has no candidate channel`
      );
    const key = this.candidateKey(request.installationId, request.candidateId);
    const existing = this.generations.get(key);
    if (existing) {
      if (existing.publicationId !== request.publicationId)
        throw new Error(
          `harness bootstrap (${this.role}/${key}) already holds candidate ${existing.id} for publication ${existing.publicationId}; refusing to reuse the candidate key for publication ${request.publicationId}`
        );
      return existing;
    }
    const generation = await this.host.prepare({
      publicationId: request.publicationId,
      entries: request.entries,
      moduleResolver: request.moduleResolver,
      ...(request.spec ?? {}),
      ...(request.installationId && this.installationServices
        ? { hostServices: await this.installationServices(request) }
        : {}),
      // F01: candidates share the same production session-persistence
      // backend as every other generation this process mounts.
      ...(this.sessionPersistence ? { sessionPersistence: this.sessionPersistence } : {})
    });
    try {
      await this.host.activate(generation, { publicationId: request.publicationId });
    } catch (error) {
      const report = await this.host.release(generation);
      throw new Error(
        `candidate activation failed for publication ${request.publicationId}${
          report.errors.length ? ` (release errors: ${report.errors.join('; ')})` : ''
        }`,
        { cause: error }
      );
    }
    this.generations.set(key, generation);
    return generation;
  }

  /**
   * P07: move one installation's live slot to an already-prepared candidate.
   * Synchronous and deliberately NOT transactional — the durable commit
   * (association, effective revision, pinned closure) has already landed
   * when this runs; this call only moves the in-process pointer. The
   * displaced live generation, if any, moves to the retiring map and keeps
   * serving its accepted in-flight work until releaseGeneration drains and
   * releases it. A crash between the durable commit and this call is
   * converged by reconcile loading the same committed version — the
   * committed publication id is checked here so a stale candidate can never
   * be swapped in under a newer commit.
   */
  switchInstallation(
    installationId: string,
    candidateId: string,
    committed: { readonly publicationId: string }
  ): { readonly previousGenerationId: string | undefined } {
    const candidate = this.generations.get(this.candidateKey(installationId, candidateId));
    if (!candidate)
      throw new Error(
        `harness bootstrap (${this.role}) holds no candidate ${candidateId} for installation ${installationId}`
      );
    if (candidate.publicationId !== committed.publicationId)
      throw new Error(
        `harness bootstrap (${this.role}) candidate ${candidateId} holds publication ${candidate.publicationId} but the durable commit says ${committed.publicationId}; refusing to switch`
      );
    const liveKey = `installation:${installationId}`;
    const previous = this.generations.get(liveKey);
    this.generations.delete(this.candidateKey(installationId, candidateId));
    this.generations.set(liveKey, candidate);
    if (previous) this.retiring.set(previous.id, previous);
    return { previousGenerationId: previous?.id };
  }

  /**
   * P07: drain and release one generation by id — the retired slot's exit
   * path. Accepts a generation in the retiring map (a displaced predecessor)
   * or one still held under a map key of this bootstrap. Null when this
   * process holds no such generation at all. A failed release keeps the
   * retiring entry so diagnostics and a retry can still reach it — never
   * "cleared and forgotten" (R05.6 discipline).
   */
  async releaseGeneration(
    generationId: string,
    options: { readonly deadlineMs?: number } = {}
  ): Promise<{ released: boolean; errors: readonly string[] } | null> {
    const retiring = this.retiring.get(generationId);
    if (retiring) {
      if (retiring.admission.inFlightCount > 0) {
        const drained = await this.host.drain(retiring, {
          reason: `${this.role} retire ${generationId}`,
          deadlineMs: options.deadlineMs ?? 10_000
        });
        if (drained.outcome === 'external-unknown' || drained.outcome === 'release-failed')
          return this.blockedDrain(retiring.id, drained.outcome);
      }
      const report = await this.host.release(retiring);
      if (report.released || report.errors.length === 0) this.retiring.delete(generationId);
      return { released: report.released, errors: report.errors };
    }
    const key = this.findGenerationKey(generationId);
    if (key === undefined) return null;
    return this.releaseKey(key, options);
  }

  private findGenerationKey(generationId: string): string | undefined {
    for (const [key, generation] of this.generations)
      if (generation.id === generationId) return key;
    return undefined;
  }

  /**
   * Prepare and activate a generation for the default composition or one
   * installation. Activation is rejected if the publication no longer
   * matches — the durable head stays authoritative (I-07): a stale
   * candidate is never swapped in.
   */
  async mount(request: HarnessMountRequest): Promise<HarnessGeneration> {
    const key = this.mountKey(request);
    const existing = this.generations.get(key);
    if (existing)
      throw new Error(
        `harness bootstrap (${this.role}/${key}) already holds generation ${existing.id}; release it before mounting a new one`
      );
    const generation = await this.host.prepare({
      publicationId: request.publicationId,
      entries: request.entries,
      moduleResolver: request.moduleResolver,
      ...(request.spec ?? {}),
      ...(request.installationId && this.installationServices
        ? { hostServices: await this.installationServices(request) }
        : {}),
      // F01: bootstrap-level injection wins — every generation this process
      // mounts persists through the same production backend.
      ...(this.sessionPersistence ? { sessionPersistence: this.sessionPersistence } : {})
    });
    try {
      await this.host.activate(generation, { publicationId: request.publicationId });
    } catch (error) {
      const report = await this.host.release(generation);
      throw new Error(
        `generation activation failed for publication ${request.publicationId}${
          report.errors.length ? ` (release errors: ${report.errors.join('; ')})` : ''
        }`,
        { cause: error }
      );
    }
    this.generations.set(key, generation);
    if (key === 'default') {
      this.defaultRuntimeMounted = true;
      // B04/B05/B07: process-level contributions registered before the
      // default generation existed apply now, each exactly once (R02.2).
      // A failed contribution application unwinds the WHOLE candidate —
      // retracted contributions, released generation — while the queued
      // intents survive for the next mount (R02.3).
      try {
        const appliedRoutes: PendingRegistration<GovernedRouteRegistration>[] = [];
        try {
          for (const pending of this.pendingRoutes) {
            if (pending.state !== 'queued') continue;
            pending.handle = this.applyGovernedRoutes(pending.contribution);
            pending.state = 'applied';
            appliedRoutes.push(pending);
          }
        } catch (error) {
          for (const applied of appliedRoutes.reverse()) {
            try {
              applied.handle?.();
            } catch {
              // Fiber-owned handles tolerate double disposal.
            }
            applied.state = 'queued';
            delete applied.handle;
          }
          throw error;
        }
        await this.applyPending(this.pendingNativeTools, (gen, definitions) =>
          registerNativeToolsOn(gen.internalContext(), definitions)
        );
        await this.applyPending(this.pendingDecisionProviders, (gen, provider) =>
          gen.internalContext().decision.registerProvider(provider)
        );
        await this.applyPending(this.pendingContextEntries, (gen, entries) =>
          registerGenerationContextEntries(gen.internalContext(), entries)
        );
      } catch (error) {
        this.generations.delete(key);
        await this.host.release(generation);
        this.requeueDefaultContributions();
        throw error;
      }
    }
    return generation;
  }

  /** Released generations own the old handles; retained contributions belong
   * to the process and must be applied again to the next generation. */
  private requeueDefaultContributions(): void {
    for (const queue of [
      this.pendingNativeTools,
      this.pendingContextEntries,
      this.pendingRoutes,
      this.pendingDecisionProviders
    ])
      for (const entry of queue) {
        if (entry.state !== 'applied') continue;
        entry.state = 'queued';
        delete entry.handle;
      }
  }

  /** Apply queued contributions of one kind; partial failure retracts (R02). */
  private async applyPending<C>(
    pending: PendingRegistration<C>[],
    apply: (generation: HarnessGeneration, contribution: C) => () => void
  ): Promise<void> {
    const applied: PendingRegistration<C>[] = [];
    try {
      for (const entry of pending) {
        if (entry.state !== 'queued') continue;
        entry.handle = apply(this.generations.get('default')!, entry.contribution);
        entry.state = 'applied';
        applied.push(entry);
      }
    } catch (error) {
      for (const entry of applied.reverse()) {
        try {
          entry.handle?.();
        } catch {
          // Retraction best-effort; the failure itself stays locatable via
          // the thrown error naming the contribution kind.
        }
        entry.state = 'queued';
        delete entry.handle;
      }
      throw error;
    }
  }

  /**
   * R05.6: drain and release one installation's generation and clear its
   * pointer on confirmed release. A release failure keeps the pointer and
   * returns the report — never "cleared and forgotten".
   */
  async releaseInstallation(
    installationId: string,
    options: { readonly deadlineMs?: number } = {}
  ): Promise<{ released: boolean; errors: readonly string[] } | null> {
    return this.releaseKey(`installation:${installationId}`, options);
  }

  /** Drain and release the process-default generation (R05.6). */
  async releaseDefault(
    options: { readonly deadlineMs?: number } = {}
  ): Promise<{ released: boolean; errors: readonly string[] } | null> {
    return this.releaseKey('default', options);
  }

  private async releaseKey(
    key: string,
    options: { readonly deadlineMs?: number }
  ): Promise<{ released: boolean; errors: readonly string[] } | null> {
    const generation = this.generations.get(key);
    if (!generation) return null;
    if (generation.admission.inFlightCount > 0) {
      const drained = await this.host.drain(generation, {
        reason: `${this.role} release ${key}`,
        deadlineMs: options.deadlineMs ?? 10_000
      });
      if (drained.outcome === 'external-unknown' || drained.outcome === 'release-failed')
        return this.blockedDrain(generation.id, drained.outcome);
    }
    const report = await this.host.release(generation);
    // R05.6: the pointer clears only on confirmed release; a failed release
    // keeps the generation registered (state release-failed) so diagnostics
    // and retry can still reach it.
    if (report.released || report.errors.length === 0) {
      this.generations.delete(key);
      if (key === 'default') this.requeueDefaultContributions();
    }
    return { released: report.released, errors: report.errors };
  }

  /**
   * B07: register process-level context entries (trusted sections and
   * reference contributors) on the default generation's SystemPrompt.
   * Queues until the default generation mounts; the returned disposer
   * retracts the entry set — queued removal or applied retraction alike,
   * idempotently (R02.2).
   */
  registerContextEntries(entries: readonly GenerationContextEntry[]): () => void {
    return this.registerContribution(this.pendingContextEntries, entries);
  }

  /**
   * B05: register projected native/first-party tools on the default
   * generation's ToolRuntime. Before the generation exists the set queues
   * and applies at mount time; the returned disposer retracts it (queued or
   * applied alike, idempotently).
   */
  readonly capabilityCatalog = new SystemCapabilityCatalog(() => {
    const runtime = this.activeGeneration?.internalContext().get('tools') as
      ToolRuntime | undefined;
    return runtime?.definitions() ?? (this.defaultRuntimeMounted ? [] : undefined);
  });

  /** Native, built-in and installed tools share one registration/lifecycle. */
  registerCapabilityTools(definitions: readonly ToolDefinition[]): () => void {
    const handles: (() => void)[] = [];
    try {
      for (const plugin of capabilityPlugins(definitions))
        handles.push(this.registerCapabilityPlugin(plugin));
    } catch (error) {
      for (const dispose of handles.reverse()) dispose();
      throw error;
    }
    return () => {
      for (const dispose of handles.splice(0).reverse()) dispose();
    };
  }

  registerCapabilityPlugin(plugin: CapabilityPlugin): () => void {
    const definitions = plugin.tools.map((tool) => ({
      ...tool,
      capabilityProvider: plugin.provider
    }));
    const retract = this.capabilityCatalog.register(definitions);
    try {
      const dispose = this.registerContribution(this.pendingNativeTools, definitions);
      return () => {
        dispose();
        retract();
      };
    } catch (error) {
      retract();
      throw error;
    }
  }

  /** Compatibility name only; there is no native-only registration path. */
  registerNativeToolDefinitions(definitions: readonly ToolDefinition[]): () => void {
    return this.registerCapabilityTools(definitions);
  }

  /** Host providers survive default-generation reload; each generation owns its registration. */
  registerDecisionProvider(provider: DecisionProvider): () => void {
    return this.registerContribution(this.pendingDecisionProviders, provider);
  }

  private registerContribution<C>(queue: PendingRegistration<C>[], contribution: C): () => void {
    const entry: PendingRegistration<C> = { contribution, state: 'queued' };
    const generation = this.generations.get('default');
    if (!generation) {
      queue.push(entry);
    } else {
      // Live default generation: apply immediately through the same
      // state machine the mount path uses.
      if (queue === this.pendingNativeTools)
        entry.handle = registerNativeToolsOn(
          generation.internalContext(),
          contribution as readonly ToolDefinition[]
        );
      else if (queue === this.pendingContextEntries)
        entry.handle = registerGenerationContextEntries(
          generation.internalContext(),
          contribution as readonly GenerationContextEntry[]
        );
      else if (queue === this.pendingDecisionProviders)
        entry.handle = generation
          .internalContext()
          .decision.registerProvider(contribution as DecisionProvider);
      entry.state = 'applied';
      queue.push(entry);
    }
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      // R02.2: queued → remove from the queue; applied → retract the live
      // registration. Both transitions are one-way and idempotent.
      if (entry.state === 'queued') {
        entry.state = 'disposed';
        const index = queue.indexOf(entry);
        if (index >= 0) queue.splice(index, 1);
        return;
      }
      if (entry.state === 'applied') {
        entry.state = 'disposed';
        entry.handle?.();
        delete entry.handle;
        const index = queue.indexOf(entry);
        if (index >= 0) queue.splice(index, 1);
      }
    };
  }

  /**
   * Register governed provider routes on the default generation (C08): every
   * native `ctx.llm` call from this process dispatches through the governed
   * KeeCo client, never through an ungoverned adapter. Before the
   * generation is mounted the registration queues and applies at mount time,
   * so entry assembly order never drops routes.
   */
  registerGovernedRoutes(registration: GovernedRouteRegistration): void {
    const generation = this.generations.get('default');
    if (!generation) {
      this.pendingRoutes.push({ contribution: registration, state: 'queued' });
      return;
    }
    const pending: PendingRegistration<GovernedRouteRegistration> = {
      contribution: registration,
      state: 'applied',
      handle: this.applyGovernedRoutes(registration)
    };
    this.pendingRoutes.push(pending);
  }

  /**
   * B04 hot-update (R03.6): PREPARE the new route set first, commit it, and
   * only then retract the previous set — a failed preparation leaves the
   * old routes serving; there is no window with no routes at all.
   */
  updateCatalogRoutes(registration: GovernedRouteRegistration): void {
    if (!this.catalogRoutes && !Object.keys(registration.routes).length) return;
    const previous = this.catalogRoutes;
    if (previous?.dispose) {
      // Replace within the existing owner: registering over its live routes
      // would conflict before the old registration could be released.
      previous.dispose.replace(
        Object.keys(registration.routes),
        this.governedAdapter(registration)
      );
      const pending = this.pendingRoutes.findIndex(
        (item) => item.contribution === previous.registration
      );
      if (pending >= 0)
        this.pendingRoutes[pending] = {
          ...this.pendingRoutes[pending]!,
          contribution: registration
        };
      previous.registration = registration;
      return;
    }
    this.catalogRoutes = { registration };
    try {
      this.registerGovernedRoutes(registration);
    } catch (error) {
      this.catalogRoutes = previous;
      throw error;
    }
    if (!previous) return;
    // Retire the old contribution too: a later generation must restore only
    // the newest routes, whether the previous set was queued or applied.
    const index = this.pendingRoutes.findIndex(
      (pending) => pending.contribution === previous.registration
    );
    if (index >= 0) {
      this.pendingRoutes[index]!.state = 'disposed';
      this.pendingRoutes.splice(index, 1);
    }
  }

  private applyGovernedRoutes(registration: GovernedRouteRegistration): () => void {
    const generation = this.generations.get('default');
    if (!generation) throw new Error('governed routes require a mounted default generation');
    const llm = generation.internalContext().get('llm') as LlmRuntime | undefined;
    if (!llm) throw new Error('generation has no live llm runtime for governed routes');
    const adapter = this.governedAdapter(registration);
    const handle = llm.registerAdapter(Object.keys(registration.routes), adapter);
    this.adapterHandles.push(handle);
    if (this.catalogRoutes?.registration === registration) this.catalogRoutes.dispose = handle;
    return handle;
  }

  private governedAdapter(registration: GovernedRouteRegistration): GovernedLlmAdapter {
    return new GovernedLlmAdapter(
      registration.routes,
      (route) => {
        const client = registration.clientFor(route);
        return {
          id: client.id,
          generate: (request) => client.generate(request)
        };
      },
      registration.resolveInvocation,
      registration.historyProjection
    );
  }

  /** Admit one controlled call on a generation (§10.3). */
  acquire(request: {
    readonly publicationId: string;
    readonly bindingId: string;
    readonly kind: 'tool' | 'model' | 'agent' | 'background';
    readonly generationId?: string;
  }): Promise<ExecutionLease> {
    if (!request.generationId && !this.generations.get('default'))
      throw new Error(`harness bootstrap (${this.role}) has no mounted generation`);
    return this.host.acquire(request);
  }

  /** Drain a generation's accepted work (§10.4 step 6—7). */
  drain(options: {
    readonly generationId?: string;
    readonly reason: string;
    readonly deadlineMs: number;
    readonly cancelGraceMs?: number;
  }): Promise<HostDrainResult> {
    const generation = options.generationId
      ? this.host.generation(options.generationId)
      : this.generations.get('default');
    if (!generation) throw new Error(`harness bootstrap (${this.role}) has no generation to drain`);
    return this.host.drain(generation, options);
  }

  snapshot(): readonly SlottedGenerationSnapshot[] {
    // P08/C12: annotate each host fact with the SLOT discipline behind it —
    // the bootstrap owns the resource keys, so only it can say which snapshot
    // is the process default, which installation a generation serves, which
    // are candidates (prepared, not yet committed), and which are retiring
    // (displaced by a committed switch, awaiting release). The projection is
    // read from the live maps at observation time — never cached, never
    // inferred from a state string alone.
    const slots = new Map<string, GenerationSlotFact>();
    for (const [key, generation] of this.generations) {
      if (key === 'default') slots.set(generation.id, { kind: 'default' });
      else if (key.startsWith('installation:'))
        slots.set(generation.id, {
          kind: 'installation',
          installationId: key.slice('installation:'.length)
        });
      else {
        const rest = key.slice('candidate:'.length);
        const separator = rest.indexOf(':');
        slots.set(generation.id, {
          kind: 'candidate',
          installationId: separator === -1 ? rest : rest.slice(0, separator),
          ...(separator === -1 ? {} : { candidateId: rest.slice(separator + 1) })
        });
      }
    }
    for (const [generationId] of this.retiring) slots.set(generationId, { kind: 'retiring' });
    return this.host.snapshot().map((fact) => {
      const slot = slots.get(fact.id);
      return { ...fact, ...(slot !== undefined ? { slot } : {}) };
    });
  }

  /** Close admission, drain, release; repeated calls share one result (C04.8). */
  close(
    options: { readonly deadlineMs?: number } = {}
  ): Promise<readonly { generationId: string; released: boolean; errors: readonly string[] }[]> {
    this.closePromise ??= (async () => {
      for (const handle of this.adapterHandles.splice(0)) {
        try {
          handle?.();
        } catch {
          // Registration handles are fiber-owned; releasing twice is inert.
        }
      }
      const reports: { generationId: string; released: boolean; errors: readonly string[] }[] = [];
      for (const owned of [...this.host.listGenerations()].reverse()) {
        const report = await this.releaseGeneration(owned.id, options);
        if (report) reports.push({ generationId: owned.id, ...report });
      }
      if (reports.every((report) => report.released)) await this.host.close();
      return reports;
    })();
    const pending = this.closePromise;
    void pending.then(
      (reports) => {
        if (reports.some((report) => !report.released) && this.closePromise === pending)
          this.closePromise = undefined;
      },
      () => {
        if (this.closePromise === pending) this.closePromise = undefined;
      }
    );
    return pending;
  }
}
