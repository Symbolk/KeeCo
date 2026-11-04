import type { NativeToolDispatchReference } from '@keeco/contracts';

// Transport only: the existing durable dispatch wrapper supplies the original
// hold. Arguments and mutable ToolRunContext properties cannot supply a fence.
const active = new WeakMap<object, NativeToolDispatchReference>();

export function nativeToolDispatchOf(execution: object): NativeToolDispatchReference | undefined {
  return active.get(execution);
}

export async function withNativeToolDispatch<T>(
  execution: object,
  reference: NativeToolDispatchReference,
  body: () => Promise<T>
): Promise<T> {
  if (active.has(execution)) throw new Error('native_tool_dispatch_already_active');
  active.set(execution, Object.freeze({ ...reference }));
  try {
    return await body();
  } finally {
    active.delete(execution);
  }
}
