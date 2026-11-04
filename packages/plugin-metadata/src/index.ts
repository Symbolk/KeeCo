import type { Plugin as CordisPlugin } from '@keeco/cordis';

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
