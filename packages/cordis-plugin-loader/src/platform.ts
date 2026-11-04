import type { ModuleLoader } from './internal.js';

export interface LoaderPlatform {
  environment(): { startTime?: number };
  internal(): ModuleLoader | undefined;
  importModule(name: string): Promise<unknown>;
}
/** Portable hosts admit only their preloaded module table through ControlledLoader. */
let platform: LoaderPlatform = {
  environment: () => ({ startTime: Date.now() }),
  internal: () => undefined,
  importModule: async () => {
    throw new Error('dynamic_module_loading_unavailable');
  }
};
export function installLoaderPlatform(value: LoaderPlatform): void {
  platform = value;
}
export function loaderPlatform(): LoaderPlatform {
  return platform;
}
