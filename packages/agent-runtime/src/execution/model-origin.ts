import {
  currentAgentRuntimeInvocationOrigin,
  requireDefaultAgentRuntimeInvocationOrigin,
  type AgentRuntimeInvocationOriginPort
} from '../platform-facilities.js';
import type { InvocationContext } from './binding.js';

/**
 * Trusted execution boundaries carry billing provenance through nested model
 * calls. This is not model authorization and never reads tool/user arguments.
 *
 * The AsyncLocalStorage carrier itself is a facility port (phase 5d,
 * 2026-10-23): the Node barrel installs the exact `node:async_hooks`
 * implementation at import; a portable host either installs a real
 * async-context facility or refuses to establish an origin (reading without
 * one stays an honest `undefined`) — never a context that silently leaks
 * across suspended awaits.
 */
const carrier = (): AgentRuntimeInvocationOriginPort =>
  requireDefaultAgentRuntimeInvocationOrigin();

/** Return a copy: a handler cannot change the authority seen by a later call. */
const clone = (origin: InvocationContext): InvocationContext =>
  structuredClone(origin);

export function withModelInvocationOrigin<T>(origin: InvocationContext, work: () => T): T {
  return carrier().run(clone(origin), work);
}

export function currentModelInvocationOrigin(): InvocationContext | undefined {
  const origin = currentAgentRuntimeInvocationOrigin();
  return origin === undefined || origin === null
    ? undefined
    : clone(origin as InvocationContext);
}
