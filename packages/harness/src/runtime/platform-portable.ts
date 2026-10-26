import 'zone.js';
import { serialize, deserialize } from '@ungap/structured-clone';
import { installRuntimePlatform, type RuntimePlatform } from './platform.js';

let contextSequence = 0;
const platform: RuntimePlatform = {
  asyncContext<T>() {
    const key = `keeco-runtime-context-${++contextSequence}`;
    let disabled = false;
    return {
      getStore: () =>
        disabled ? undefined : (Zone.current.get(key) as { value: T } | undefined)?.value,
      run: <R>(value: T, operation: () => R): R =>
        Zone.current.fork({ name: key, properties: { [key]: { value } } }).run(operation),
      disable: () => {
        disabled = true;
      }
    };
  },
  isPromise: (value): value is Promise<unknown> => value instanceof Promise,
  isAbsolutePath: (value) => value.startsWith('/'),
  checkpoint: {
    serialize: (value) =>
      new TextEncoder().encode(
        JSON.stringify({ format: 'keeco-structured-checkpoint-v1', records: serialize(value) })
      ),
    deserialize: (bytes) => {
      const encoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as {
        format?: unknown;
        records?: unknown;
      };
      if (encoded.format !== 'keeco-structured-checkpoint-v1' || !Array.isArray(encoded.records))
        throw new Error('session_checkpoint_format_unsupported');
      return deserialize(encoded.records);
    }
  }
};

/** Bundle async functions as generators so Zone owns every Promise continuation.
 * Hosts must verify this transform; native await bypasses portable async context. */
export function installPortableRuntimePlatform(
  options: { onUnhandledRejection?: () => void } = {}
): void {
  installRuntimePlatform(platform);
  if (options.onUnhandledRejection) {
    // Native realms have no console. Forward the real failure to their finite
    // fail-closed host lane rather than masking it with a console ReferenceError.
    const symbols = Zone as unknown as { __symbol__(name: string): string; [key: string]: unknown };
    symbols[symbols.__symbol__('ignoreConsoleErrorUncaughtError')] = true;
    symbols[symbols.__symbol__('unhandledPromiseRejectionHandler')] = options.onUnhandledRejection;
  }
}

/** Reentrant owner gates use exactly the same host async context implementation. */
export function createPortableRuntimeAsyncContext<T>() {
  return platform.asyncContext<T>();
}
