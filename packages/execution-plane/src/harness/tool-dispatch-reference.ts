import type { NativeToolDispatchReference } from '@keeco/contracts';

// Transport only: the existing durable dispatch wrapper supplies the original
// hold. Arguments and mutable ToolRunContext properties cannot supply a fence.
const active = new WeakMap<object, NativeToolDispatchReference>();
export type NativeChildWait = <T>(work: () => Promise<T>, signal: AbortSignal) => Promise<T>;
const waits = new WeakMap<object, NativeChildWait>();
export function nativeChildWaitOf(execution: object): NativeChildWait | undefined {
  return waits.get(execution);
}

export function nativeToolDispatchOf(execution: object): NativeToolDispatchReference | undefined {
  return active.get(execution);
}

export async function withNativeToolDispatch<T>(
  execution: object,
  reference: NativeToolDispatchReference,
  body: () => Promise<T>,
  wait?: NativeChildWait
): Promise<T> {
  if (active.has(execution)) throw new Error('native_tool_dispatch_already_active');
  active.set(execution, Object.freeze({ ...reference }));
  if (wait) waits.set(execution, wait);
  try {
    return await body();
  } finally {
    active.delete(execution);
    waits.delete(execution);
  }
}
