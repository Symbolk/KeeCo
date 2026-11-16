import type { Context, Plugin as CordisPlugin } from '@keeco/cordis';

/** KeeCo catalog declarations; the Cordis kernel neither interprets nor owns them. */
export interface PluginMetadata {
  session?: {
    readonly plugin: Plugin;
    /** Governed capability declarations, never an authorization grant. */
    readonly capabilities?: readonly string[];
    readonly config?: unknown;
  };
  /** Public form schema only; Config remains the runtime validator. */
  ConfigSchema?: Readonly<Record<string, unknown>>;
}

export type Plugin<T = unknown> = CordisPlugin<T> & PluginMetadata;
export type PluginObject<T = unknown> = CordisPlugin.Object<T> & PluginMetadata;

/** Declare an existing host tool surface and mount only the operations sealed for this Session. */
export function sessionCapabilityModule(
  name: string,
  capabilities: readonly string[],
  initiallyVisible: readonly string[] = []
): NonNullable<PluginMetadata['session']> {
  return {
    capabilities,
    plugin: {
      name,
      inject: ['sessionCapabilities'],
      apply(ctx) {
        const host = ctx.get('sessionCapabilities') as {
          register(
            context: Context,
            capabilities: readonly string[],
            options: { initiallyVisible: readonly string[] }
          ): void;
        };
        host.register(ctx, capabilities, { initiallyVisible });
      }
    }
  };
}
