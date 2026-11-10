import type { ExecutionBinding } from './binding.js';
import { directExternalCapability } from './direct-external.js';

/** These bindings have their own graph or direct tool driver; neither uses a coordinator model. */
export function requiresLedgerDriver(binding: ExecutionBinding | null | undefined): boolean {
  return !!binding?.graph || directExternalCapability(binding) !== null;
}

/** After publication matching, decide whether the durable kind permits Harness routing. */
export function routeBeforeHarness(
  executionKind: string | null | undefined,
  binding: ExecutionBinding | null | undefined
): 'legacy' | 'unrouted' | null {
  if (executionKind === 'harness') return null;
  if (executionKind != null && executionKind !== 'legacy') return 'unrouted';
  return requiresLedgerDriver(binding) ? 'legacy' : null;
}
