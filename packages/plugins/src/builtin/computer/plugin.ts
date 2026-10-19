/**
 * Computer-use plugin definition (WP08 minimal vertical) — the capability
 * bundle the composition root mounts. It now lives in the computer builtin
 * module: the module owns the bundle assembly and the Cordis lifecycle
 * (`cordis.ts`), while the service, provider registry and the pinned cua
 * driver adapter stay in `@keeco/computer-use` / `@keeco/computer-use-cua`
 * (driver isolation unchanged).
 *
 * What mounting means here: one CuaProvider over the pinned, digest-verified
 * cua-driver binary (CLI transport), one provider-registry entry under the
 * `cua` alias, one ComputerUseService over the shared interaction store +
 * WP04 authority, and the fixed four-tool whitelist registered on the host's
 * tool runtime through the host-provided registrar.
 */

import type { CuaProvider } from '@keeco/computer-use-cua';
import type { InteractionStore, OwnedAttachmentPort } from '@keeco/interaction-runtime';
import { InteractionAuthority } from '@keeco/interaction-runtime';
import { ComputerUseService, type ProviderRegistry } from '@keeco/computer-use';
import { COMPUTER_TOOL_WHITELIST, createComputerUseToolAccess } from './tools.js';

export const COMPUTER_USE_PLUGIN_ID = 'computer-use';

export interface ComputerUsePluginDeps {
  readonly store: InteractionStore;
  readonly authoritySource: ConstructorParameters<typeof InteractionAuthority>[0]['source'];
  readonly attachments: OwnedAttachmentPort;
  readonly node: { nodeId: string; authorityDomain: string };
  /**
   * The pinned driver installation (operator-configured). The composition
   * root has ALREADY verified it with verifyDriverInstallation (config
   * driverSha256 pin over the on-disk binary — never model/client input,
   * §8); the plugin trusts its internal deps and does not re-hash at boot.
   */
  readonly driver: {
    /** Absolute path to the pinned cua-driver binary. */
    readonly binaryPath: string;
    readonly socketPath?: string;
    /** The manifest-pinned version (e.g. 0.34.1). */
    readonly version: string;
    /** Per-CLI-call wall budget; default 60s in the client. */
    readonly timeoutMs?: number;
  };
  /** Agent lease TTL; the service default applies when omitted. */
  readonly leaseTtlMs?: number;
  /** WP12 step 5 capacity limit; omitted = unlimited. */
  readonly capacity?: { maxLive: number };
}

export interface ComputerUsePlugin {
  readonly id: string;
  readonly providerId: 'cua';
  readonly tools: typeof COMPUTER_TOOL_WHITELIST;
  readonly service: ComputerUseService;
  readonly provider: CuaProvider;
  readonly invoke: ReturnType<typeof createComputerUseToolAccess>;
  /** True once disposal started; the bundle refuses new work from then on. */
  readonly closed: boolean;
  /**
   * Host-shutdown disposal: kills every launched app and ends lifecycle
   * sessions. The composition root and the module's Cordis plugin both call
   * it; the underlying dispose runs exactly once and every caller observes
   * the same result. A graceful exit that leaks a launched app is the §21
   * orphan failure.
   */
  close(): Promise<{ disposed: number; leftovers: number }>;
  /** Host-driven registration: the host owns the tool runtime, not this plugin. */
  registerTools(
    register: (
      definitions: ReadonlyArray<{
        id: string;
        description: string;
        sideEffect: string;
        schema: Record<string, unknown>;
      }>
    ) => () => void
  ): () => void;
}

/**
 * Assemble the computer-use capability. The driver adapter import is
 * deferred so contract-only consumers of this package do not pay for the
 * driver dependency at load time.
 */
export async function defineComputerUsePlugin(
  deps: ComputerUsePluginDeps,
  registry: ProviderRegistry
): Promise<ComputerUsePlugin> {
  const { CuaDriverCliClient, CuaProvider } = await import('@keeco/computer-use-cua');
  const client = new CuaDriverCliClient({
    binaryPath: deps.driver.binaryPath,
    ...(deps.driver.socketPath ? { socketPath: deps.driver.socketPath } : {}),
    ...(deps.driver.timeoutMs === undefined ? {} : { timeoutMs: deps.driver.timeoutMs })
  });
  const provider = new CuaProvider({
    client,
    version: deps.driver.version,
    attachments: deps.attachments
  });
  const removeProvider = registry.register('cua', provider);
  const authority = new InteractionAuthority({ source: deps.authoritySource });
  const service = new ComputerUseService({
    store: deps.store,
    provider,
    authority,
    node: deps.node,
    ...(deps.leaseTtlMs === undefined ? {} : { leaseTtlMs: deps.leaseTtlMs }),
    ...(deps.capacity === undefined ? {} : { capacity: deps.capacity })
  });
  const invoke = createComputerUseToolAccess(service);
  let closed = false;
  let closing: Promise<{ disposed: number; leftovers: number }> | null = null;
  const registrations = new Set<() => void>();
  const close = (): Promise<{ disposed: number; leftovers: number }> => {
    closed = true;
    closing ??= (async () => {
      const failures: unknown[] = [];
      for (const dispose of [...registrations]) {
        try {
          dispose();
        } catch (error) {
          failures.push(error);
        }
      }
      const result = await provider.dispose();
      if (!result.leftovers) removeProvider();
      if (failures.length)
        throw new AggregateError(failures, 'computer-use_registration_cleanup_failed');
      return result;
    })();
    return closing;
  };
  return {
    id: COMPUTER_USE_PLUGIN_ID,
    providerId: 'cua',
    tools: COMPUTER_TOOL_WHITELIST,
    service,
    provider,
    get closed() {
      return closed;
    },
    async invoke(...args) {
      if (closed) throw new Error('computer-use_plugin_closed');
      return invoke(...args);
    },
    close,
    registerTools(register) {
      if (closed) throw new Error('computer-use_plugin_closed');
      const retract = register(
        COMPUTER_TOOL_WHITELIST.map((tool) => ({
          id: tool.id,
          description: tool.description,
          sideEffect: tool.sideEffect,
          schema: tool.schema
        }))
      );
      const dispose = () => {
        if (!registrations.has(dispose)) return;
        retract();
        registrations.delete(dispose);
      };
      registrations.add(dispose);
      return dispose;
    }
  };
}
