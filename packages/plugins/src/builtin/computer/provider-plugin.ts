/** Provider-neutral assembly under the existing Cordis computer owner. */
import type { Provider, InteractionStore, AuthoritySource } from '@keeco/interaction-runtime';
import { InteractionAuthority } from '@keeco/interaction-runtime';
import { ComputerUseService, type ProviderRegistry } from '@keeco/computer-use';
import { COMPUTER_TOOL_WHITELIST, createComputerUseToolAccess } from './tools.js';
export const COMPUTER_USE_PLUGIN_ID = 'computer-use';
export interface DisposableComputerProvider extends Provider {
  dispose(): Promise<{ disposed: number; leftovers: number }>;
}
export interface ComputerProviderPluginDeps<P extends DisposableComputerProvider> {
  store: InteractionStore;
  authoritySource: AuthoritySource;
  node: { nodeId: string; authorityDomain: string };
  providerId: string;
  provider: P;
  leaseTtlMs?: number;
  capacity?: { maxLive: number };
  /** Resolved by the trusted host; never accepted from a tool argument. */
  attachEndpointRef?: string;
}
export interface ComputerProviderPlugin<
  P extends DisposableComputerProvider = DisposableComputerProvider
> {
  readonly id: string;
  readonly providerId: string;
  readonly tools: typeof COMPUTER_TOOL_WHITELIST;
  readonly service: ComputerUseService;
  readonly provider: P;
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

export function defineComputerProviderPlugin<P extends DisposableComputerProvider>(
  deps: ComputerProviderPluginDeps<P>,
  registry: ProviderRegistry
): ComputerProviderPlugin<P> {
  const provider = deps.provider;
  const removeProvider = registry.register(deps.providerId, provider);
  const authority = new InteractionAuthority({ source: deps.authoritySource });
  const service = new ComputerUseService({
    store: deps.store,
    provider,
    authority,
    node: deps.node,
    ...(deps.leaseTtlMs === undefined ? {} : { leaseTtlMs: deps.leaseTtlMs }),
    ...(deps.capacity === undefined ? {} : { capacity: deps.capacity }),
    ...(deps.attachEndpointRef === undefined ? {} : { attachEndpointRef: deps.attachEndpointRef })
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
    providerId: deps.providerId,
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
