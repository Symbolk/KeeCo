import { isDeepStrictEqual } from 'node:util';
import { AppStoreError, type AppStoreInstallations } from '@keeco/plugin-platform/resources';
import type { AppStoreOwner, AppStorePreparationScope } from '@keeco/contracts';
import type {
  BoundApplicationSource,
  BoundTool,
  ExecutionBindingAuthorityDeps,
  ExecutionPrincipal
} from '@keeco/agent-runtime';

type ResolvedSource = {
  pin: BoundApplicationSource;
  scope: AppStorePreparationScope;
  /** Capabilities actually supported by this immutable installed revision. */
  capabilities?: readonly string[];
  /** Original credential/host lifetime, enclosing the original installation guard. */
  consume<T>(task: () => Promise<T>): Promise<T>;
};
export interface InstalledApplicationSourceAdapter {
  readonly itemId: string;
  readonly capabilities: readonly string[];
  /** Reads admitted local content, never discovers/downloads a publication. */
  resolve(
    owner: AppStoreOwner,
    installationId: string,
    revisionId?: string
  ): Promise<ResolvedSource>;
  /** An installed provider without selected resources adds no source to a new Run. */
  selected(source: ResolvedSource): Promise<boolean>;
}

/** The original installation ledger supplies immutable references to the original
 * Run binding. This adapter owns neither installations nor resource permissions. */
export function localResourceSourceBindings(options: {
  installations: AppStoreInstallations;
  owner(principal: ExecutionPrincipal): Promise<AppStoreOwner>;
  withOwnerCommitGuard<T>(principal: ExecutionPrincipal, task: () => Promise<T>): Promise<T>;
  adapters(): readonly InstalledApplicationSourceAdapter[];
}): NonNullable<ExecutionBindingAuthorityDeps['applicationSources']> {
  const denied = () => new AppStoreError('app_store_admission_denied');
  const adaptersFor = (tool: BoundTool) =>
    options.adapters().filter((adapter) => adapter.capabilities.includes(tool.capability));
  async function resolvePinned(principal: ExecutionPrincipal, tool: BoundTool) {
    const owner = await options.owner(principal);
    const adapters = adaptersFor(tool);
    if (!tool.applicationSources) throw denied();
    const resolved: ResolvedSource[] = [];
    for (const pin of tool.applicationSources) {
      const matches = adapters.filter((adapter) => adapter.itemId === pin.itemId);
      if (matches.length !== 1) throw denied();
      const value = await matches[0]!.resolve(owner, pin.installationId, pin.revisionId);
      if (
        !isDeepStrictEqual(pin, value.pin) ||
        (value.capabilities && !value.capabilities.includes(tool.capability))
      )
        throw denied();
      resolved.push(value);
    }
    return { owner, resolved };
  }
  async function consume<T>(
    principal: ExecutionPrincipal,
    tools: readonly BoundTool[],
    task: () => Promise<T>,
    fresh: boolean
  ): Promise<T> {
    const snapshot = structuredClone(tools);
    const owner = await options.owner(principal);
    const installations = options.installations;
    const sources = new Map<string, ResolvedSource>();
    for (const tool of snapshot) {
      const selected = await resolvePinned(principal, tool);
      if (!isDeepStrictEqual(owner, selected.owner)) throw denied();
      for (const source of selected.resolved) {
        const previous = sources.get(source.pin.installationId);
        if (previous && !isDeepStrictEqual(previous.pin, source.pin)) throw denied();
        sources.set(source.pin.installationId, source);
      }
    }
    const verify = async () => {
      if (
        !isDeepStrictEqual(snapshot, tools) ||
        !isDeepStrictEqual(owner, await options.owner(principal))
      )
        throw denied();
      for (const tool of snapshot) await resolvePinned(principal, tool);
    };
    const ordered = [...sources.values()].sort((a, b) =>
      a.pin.installationId.localeCompare(b.pin.installationId)
    );
    async function guarded(index: number): Promise<T> {
      const source = ordered[index];
      if (!source) {
        await verify();
        const result = await task();
        await verify();
        return result;
      }
      const current = await installations.get(owner, source.pin.installationId);
      if (
        !current ||
        !installations.withUseCommitGuard ||
        (fresh && current.effectiveRevisionId !== source.pin.revisionId)
      )
        throw denied();
      return source.consume(() =>
        installations.withUseCommitGuard!(
          current,
          source.scope,
          () => guarded(index + 1),
          source.pin.revisionId
        )
      );
    }
    return options.withOwnerCommitGuard(principal, () => guarded(0));
  }
  return {
    async resolve(principal, tool) {
      const adapters = adaptersFor(tool);
      if (!adapters.length) return undefined;
      const owner = await options.owner(principal);
      const pins: BoundApplicationSource[] = [];
      for (const installation of await options.installations.list(owner)) {
        if (
          installation.desiredState !== 'enabled' ||
          !installation.admissionOpen ||
          !installation.effectiveRevisionId
        )
          continue;
        const matches = adapters.filter((adapter) => adapter.itemId === installation.itemId);
        if (!matches.length) continue;
        if (matches.length !== 1) throw denied();
        const source = await matches[0]!.resolve(owner, installation.id);
        if (source.capabilities && !source.capabilities.includes(tool.capability)) continue;
        if (await matches[0]!.selected(source)) pins.push(source.pin);
      }
      if (pins.length > 128) throw denied();
      return pins.sort((a, b) => a.installationId.localeCompare(b.installationId));
    },
    async revalidate(principal, tool) {
      await resolvePinned(principal, tool);
    },
    withCommitGuard(principal, tools, task, input) {
      return consume(principal, tools, task, input?.newAdmission === true);
    }
  };
}
