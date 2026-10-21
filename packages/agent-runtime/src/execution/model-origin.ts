import { AsyncLocalStorage } from 'node:async_hooks';
import type { InvocationContext } from './binding.js';

const origins = new AsyncLocalStorage<InvocationContext>();

/** Trusted execution boundaries carry billing provenance through nested model
 * calls. This is not model authorization and never reads tool/user arguments. */
export function withModelInvocationOrigin<T>(origin: InvocationContext, work: () => T): T {
  return origins.run(structuredClone(origin), work);
}

/** Return a copy: a handler cannot change the authority seen by a later call. */
export function currentModelInvocationOrigin(): InvocationContext | undefined {
  const origin = origins.getStore();
  return origin ? structuredClone(origin) : undefined;
}
