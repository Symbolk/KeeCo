import { FiberState, type Context, type Fiber, type Plugin } from '@keeco/cordis';
import {
  isOnDemandSessionTool,
  type BoundSessionPlugin,
  type BoundTool,
  type ExecutionBinding
} from '@keeco/agent-runtime';
import { sessionPluginSelectionKey, type SessionPluginLifecycle } from '@keeco/contracts';
import { boundPluginAdoption, type BoundPluginAdoption } from '../session-plugin-adoption.js';

/** One state change as the run observes it. The writer numbers and times it. */
export type SessionPluginLifecycleUpdate = Omit<SessionPluginLifecycle, 'revision' | 'at'> & {
  /** The row's title, worded as the adoption fact words it. */
  title: string;
};
/** Receives each state change of a plugin. It must never throw into the run. */
export type SessionPluginLifecycleSink = (update: SessionPluginLifecycleUpdate) => void;
export interface SessionPluginLifecycleContext {
  runId: string;
  sessionId: string | undefined;
  sourceInputSeq: number | undefined;
  tenantId: string;
}
/** Asks the host where to publish a run's plugin lifecycle, before its plugins mount. */
export type SessionPluginLifecycleSource = (
  context: SessionPluginLifecycleContext
) => SessionPluginLifecycleSink | undefined;

/** A module of a composition scope, with the plugin object its fiber will run. */
export interface LifecycleModule {
  row: BoundSessionPlugin;
  plugin: Plugin | undefined;
}

/** Observes the fibers a run mounts for its plugins and publishes their standing. */
export interface PluginLifecycleObserver {
  /** Modules about to mount in one scope. The returned function re-reads them once mounted. */
  scope(
    scope: Context,
    modules: readonly LifecycleModule[],
    tools: readonly BoundTool[]
  ): { mounted(): void; failed(error: unknown): void };
  /** An adapter that supplies a plugin's tools without a Cordis module. */
  adapter(fiber: Fiber, name: string, confirmed: boolean): void;
}

type LifecycleState = SessionPluginLifecycle['state'];

/** The adapter name `sessionPluginAdapters` gives the tools of one plugin or connection. */
function adapterId(tool: BoundTool): string | undefined {
  if (tool.cordis) return `${tool.cordis.sourceNamespace}:${tool.cordis.packageKey}`;
  if (tool.plugin) return tool.plugin.installationId;
  if (tool.connector) return `connector:${tool.connector.connectorId}`;
  return undefined;
}

/** The key a module's fiber is known by: a fiber's runtime is the plugin itself, or an object
 * plugin's `apply`. */
function keyOf(plugin: Plugin): unknown {
  return typeof plugin === 'function' ? plugin : plugin.apply;
}

/** The first line of the first failure, past the aggregates a cleanup wraps its errors in. */
function firstLine(error: unknown): string | undefined {
  let cause = error;
  for (let depth = 0; depth < 8; depth++) {
    const errors =
      cause && typeof cause === 'object' && 'errors' in cause
        ? (cause as { errors?: unknown[] }).errors
        : undefined;
    if (!Array.isArray(errors) || !errors.length) break;
    cause = errors[0];
  }
  const text = cause instanceof Error ? cause.message : String(cause ?? '');
  const line = text.split(/\r?\n/, 1)[0] ?? '';
  return line ? line.slice(0, 300) : undefined;
}

/** One plugin installation of one run: every fiber mounted for it and its last checkpoint. */
class InstallationLifecycle {
  private readonly fibers = new Map<Fiber, boolean>();
  /** Whether the installation ever stood assembled; a failure after that is a failed release. */
  private assembled = false;
  private revision = 0;
  private last: LifecycleState | undefined;
  private following = false;
  /** Set by a failed or released checkpoint: the fibers left behind no longer change it. */
  private ended = false;

  constructor(
    private readonly adoption: BoundPluginAdoption,
    private readonly dependencies: readonly string[],
    private readonly provided: readonly string[],
    private readonly capabilities: number,
    private readonly sink: SessionPluginLifecycleSink
  ) {}

  track(fiber: Fiber) {
    // A fiber not seen before is a new mount: it reopens an installation already settled.
    if (!this.fibers.has(fiber)) this.ended = false;
    this.fibers.set(fiber, true);
  }

  /** Reads the fibers where they stand. A finished mount or release settles through `await()`,
   * the public way to learn whether a fiber's own startup or cleanup failed. */
  evaluate(): void {
    if (this.ended || !this.fibers.size) return;
    const fibers = [...this.fibers.keys()];
    const states = fibers.map((fiber) => fiber.state);
    if (states.every((state) => state === FiberState.ACTIVE)) this.assembled = true;
    if (states.includes(FiberState.FAILED)) return void this.settle('failed');
    // A fiber is pending for an instant when created. It waits only while a declared
    // dependency of its own is not available.
    const waiting = fibers.some((fiber) => this.missing(fiber).length > 0);
    if (!this.assembled) {
      // What follows a mount that never completed is its rollback, not a release: the mount's
      // own failure is what gets reported.
      this.publish(waiting ? 'pending' : 'mounting');
      return this.follow(fibers);
    }
    if (states.every((state) => state === FiberState.DISPOSED)) return void this.settle('ended');
    // Some fibers are gone or leaving while others still stand: the installation is on its way out.
    if (states.includes(FiberState.UNLOADING) || states.includes(FiberState.DISPOSED)) {
      this.publish('releasing');
      return this.follow(fibers);
    }
    if (waiting) {
      this.publish('pending');
      return this.follow(fibers);
    }
    if (states.every((state) => state === FiberState.ACTIVE)) return this.publish('mounted');
    this.publish('mounting');
    this.follow(fibers);
  }

  /** The dependencies a fiber declares that no service answers for yet. */
  private missing(fiber: Fiber): readonly string[] {
    return Object.keys(fiber.inject).filter((name) => fiber.ctx.get(name) === undefined);
  }

  /**
   * Reads again once the in-flight transitions end. A fiber's last event can outlive the
   * listener that watches it: an adapter's own listener goes with the adapter.
   */
  private follow(fibers: Fiber[]) {
    const busy = fibers.filter((fiber) => fiber.inertia);
    if (!busy.length || this.following) return;
    this.following = true;
    void Promise.all(busy.map((fiber) => fiber.inertia!.catch(() => undefined))).then(() => {
      this.following = false;
      this.evaluate();
    });
  }

  /** The mount threw: the plugin did not start, or the fibers it left behind did not confirm. */
  failed(error: unknown) {
    this.publish('failed', this.assembled ? 'release' : 'mount', error);
  }

  private async settle(ended: 'failed' | 'ended') {
    const outcomes = await Promise.all(
      [...this.fibers.keys()].map((fiber) =>
        fiber.await().then(
          () => undefined,
          (error: unknown) => error
        )
      )
    );
    // A failed mount settles the installation while the fibers it left behind are read.
    if (this.ended) return;
    const failure = outcomes.find((outcome) => outcome !== undefined);
    if (failure !== undefined || ended === 'failed')
      return this.publish('failed', this.assembled ? 'release' : 'mount', failure);
    return this.publish('released');
  }

  private publish(state: LifecycleState, phase?: 'mount' | 'release', error?: unknown) {
    // Each standing is published once: a later change of the same standing carries nothing new.
    if (state === this.last) return;
    this.last = state;
    if (state === 'failed' || state === 'released') this.ended = true;
    this.revision += 1;
    const fibers = [...this.fibers.keys()];
    const message = firstLine(error);
    try {
      this.sink({
        state,
        title: `载入插件 ${this.adoption.name}`,
        ...(phase ? { phase } : {}),
        ...(message ? { error: message } : {}),
        pluginId: this.adoption.packageKey,
        installationId: this.adoption.installationId,
        controlVersion: this.adoption.installationControlVersion,
        packageVersion: this.adoption.packageVersion,
        ...(this.adoption.catalogKind ? { catalogKind: this.adoption.catalogKind } : {}),
        ...(this.adoption.product ? { product: this.adoption.product } : {}),
        dependencies: this.dependencies.map((name) => ({
          name,
          satisfied: fibers.some((fiber) => fiber.uid !== null && fiber.ctx.get(name) !== undefined)
        })),
        effects: { provided: [...this.provided], capabilities: this.capabilities }
      });
    } catch {
      // A report is a record of the run, never a step in it.
    }
  }
}

/**
 * One observer per run. It shares the adoption's identity for each plugin, so a lifecycle
 * checkpoint and the adoption fact meet on the same session row.
 */
export function pluginLifecycleObserver(
  binding: ExecutionBinding,
  sink: SessionPluginLifecycleSink
): PluginLifecycleObserver {
  const adoptions = new Map<string, BoundPluginAdoption>();
  const capabilities = new Map<string, number>();
  for (const tool of binding.tools) {
    const adoption = boundPluginAdoption(tool, binding.pluginComposition ?? []);
    if (!adoption) continue;
    // The first tool of an installation names it, as the adoption recorder keeps the earliest.
    if (!adoptions.has(adoption.installationId)) adoptions.set(adoption.installationId, adoption);
    capabilities.set(adoption.installationId, (capabilities.get(adoption.installationId) ?? 0) + 1);
  }
  const installations = new Map<string, InstallationLifecycle>();
  const lifecycle = (
    installationId: string,
    dependencies: readonly string[],
    provided: readonly string[]
  ): InstallationLifecycle | undefined => {
    const existing = installations.get(installationId);
    if (existing) return existing;
    const adoption = adoptions.get(installationId);
    // The binding grants this plugin no operation, so the session holds no row for it.
    if (!adoption) return;
    const created = new InstallationLifecycle(
      adoption,
      dependencies,
      provided,
      capabilities.get(installationId) ?? 0,
      sink
    );
    installations.set(installationId, created);
    return created;
  };
  const toolsOfRow = (row: BoundSessionPlugin) =>
    binding.tools.filter(
      (tool) =>
        tool.sessionPlugin &&
        sessionPluginSelectionKey(tool.sessionPlugin) === sessionPluginSelectionKey(row.selection)
    );
  return {
    scope(scope, modules) {
      const byPlugin = new Map<unknown, InstallationLifecycle>();
      for (const { row, plugin } of modules) {
        const tools = toolsOfRow(row);
        const installationId =
          row.native?.installationId ??
          tools
            .map(
              (tool) => boundPluginAdoption(tool, binding.pluginComposition ?? [])?.installationId
            )
            .find(Boolean);
        const tracker = installationId && lifecycle(installationId, row.inject, row.provide);
        if (tracker && plugin) byPlugin.set(keyOf(plugin), tracker);
      }
      const owners = new Map<Fiber, InstallationLifecycle>();
      const read = () => {
        for (const tracker of new Set(owners.values())) tracker.evaluate();
      };
      scope.on('internal/plugin', (fiber: Fiber) => {
        if (fiber.uid === null) return read();
        const tracker = byPlugin.get(fiber.runtime?.callback);
        if (!tracker) return;
        owners.set(fiber, tracker);
        tracker.track(fiber);
        tracker.evaluate();
      });
      scope.on('internal/status', read);
      return {
        mounted: read,
        failed(error) {
          for (const tracker of new Set(byPlugin.values())) tracker.failed(error);
        }
      };
    },
    adapter(fiber, name, confirmed) {
      const tools = binding.tools.filter(
        (tool) => adapterId(tool) === name.slice('session-adapter:'.length)
      );
      // An automatic plugin that has not been loaded on request stays invisible, as for adoption.
      if (
        !confirmed &&
        tools.every((tool) => isOnDemandSessionTool(tool, binding.pluginComposition))
      )
        return;
      const installationId = tools
        .map((tool) => boundPluginAdoption(tool, binding.pluginComposition ?? [])?.installationId)
        .find(Boolean);
      // A connection without a plugin installation has no plugin row.
      if (!installationId) return;
      const tracker = lifecycle(installationId, [], []);
      if (!tracker) return;
      tracker.track(fiber);
      fiber.ctx.on('internal/status', () => tracker.evaluate());
      tracker.evaluate();
      // The mount reports its own failure; a failed release is read from the fibers instead.
      void fiber.await().catch((error: unknown) => tracker.failed(error));
    }
  };
}
