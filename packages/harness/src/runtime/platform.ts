/** Host facilities for the shared loop. No identity or authorization is ambient here. */
export interface RuntimeAsyncContext<T> {
  getStore(): T | undefined;
  run<R>(value: T, operation: () => R): R;
  disable(): void;
}
export interface RuntimePlatform {
  asyncContext<T>(): RuntimeAsyncContext<T>;
  isPromise(value: unknown): value is Promise<unknown>;
  isAbsolutePath(value: string): boolean;
  checkpoint: { serialize(value: unknown): Uint8Array; deserialize(bytes: Uint8Array): unknown };
}
let platform: RuntimePlatform | undefined;
/** Install once per host realm before mounting any generation. */
export function installRuntimePlatform(value: RuntimePlatform): void {
  if (platform && platform !== value) throw new Error('harness_platform_already_installed');
  platform = value;
}
export function runtimePlatform(): RuntimePlatform {
  if (!platform) throw new Error('harness_platform_required');
  return platform;
}
