import { isBindingIntact, type ExecutionBinding } from '@keeco/agent-runtime';
import type { SessionAdmissionStore } from '@keeco/plugins/builtin/sessions';
import type { RunFacts } from './session-advance.js';

/**
 * Capability ownership gate for the unified-session advance lane (2026-10-16).
 *
 * Browser-use resources are process-local to the API (design §"一 resource 一
 * browser process"); the worker never composes them. The worker's dispatch
 * loops already leave capability-mismatched RUNS pending (runToolsServableLocally
 * in canServeRun), but the session lane has a second, quieter hazard: a worker
 * that advances a browser session seals fresh child-run bindings from ITS OWN
 * tool face — the model simply never sees the browser tools, with no error
 * anywhere on any surface. Wrapping the lane's admission keeps such sessions
 * converging on the process that can actually serve their sealed tool face,
 * while every other admission behavior (scan, control, queue) forwards
 * untouched.
 *
 * Honest boundary: the gate checks the CURRENT mainline run's sealed tools.
 * The first turn has no durable session tool face yet — the claiming process
 * chooses it — so a composition may declare the DEPLOYMENT's intended
 * first-turn face (firstTurnCapabilities below): when some process in this
 * deployment composes capabilities this process cannot serve, first-turn
 * claims are refused and the session converges on a process that seals the
 * full face (the same leave-pending philosophy as runToolsServableLocally).
 * Compositions that do not declare the fact keep the original window: the
 * first turn advances on any process. The complete fix remains a durable
 * session-level tool face or WP11 remote dispatch.
 */

export interface SessionCapabilityGateOptions {
  /** The lane's real admission (PgSessionAdmission); every method forwards. */
  readonly admission: SessionAdmissionStore;
  /**
   * The session's current mainline run facts, or null when the session has no
   * bound mainline (first turn) or the run is no longer readable.
   */
  readonly mainlineFacts: (
    scope: { tenantId: string },
    sessionId: string
  ) => Promise<RunFacts | null>;
  /** An accepted first input already has a sealed face; it does not need the
   * deployment's broader default face. Authorization still runs at admission. */
  readonly firstTurnBinding?: (
    scope: { tenantId: string },
    sessionId: string
  ) => Promise<ExecutionBinding | null>;
  /**
   * The deployment's intended first-turn tool face — capabilities some process
   * in this deployment composes into a session's FIRST mainline binding.
   * Consulted only when no mainline is bound; a non-empty list this process
   * cannot fully serve makes the gate refuse the first-turn claim. Absent or
   * empty, first turns advance on any process (documented window).
   */
  readonly firstTurnCapabilities?: () => Promise<readonly string[]> | readonly string[];
  /** True when this process's mounted targets can execute every capability. */
  readonly canServeCapabilities: (capabilities: readonly string[]) => boolean;
}

/**
 * Wraps an admission so its canExecuteSession ALSO requires this process to
 * serve every capability of the session's current mainline tool face. All
 * other properties (including the scheduler's scan) forward bound to the
 * original admission.
 */
export function createCapabilityGatedAdmission(
  options: SessionCapabilityGateOptions
): SessionAdmissionStore {
  const {
    admission,
    mainlineFacts,
    firstTurnBinding,
    firstTurnCapabilities,
    canServeCapabilities
  } = options;
  return new Proxy(admission, {
    get(target, property, _receiver) {
      if (property !== 'canExecuteSession') {
        const value = Reflect.get(target, property, target);
        return typeof value === 'function'
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      }
      return async (scope: { tenantId: string }, sessionId: string): Promise<boolean> => {
        const inner = target.canExecuteSession;
        if (inner && !(await inner.call(target, scope, sessionId))) return false;
        const facts = await mainlineFacts(scope, sessionId);
        if (!facts) {
          const binding = await firstTurnBinding?.(scope, sessionId);
          if (binding) {
            try {
              if (!isBindingIntact(binding) || binding.principal.tenantId !== scope.tenantId)
                return false;
              return canServeCapabilities(binding.tools.map((tool) => tool.capability));
            } catch {
              return false;
            }
          }
          // First turn: no durable tool face exists yet. Gate on the
          // deployment's declared face when the composition supplies one.
          const intended = firstTurnCapabilities ? await firstTurnCapabilities() : [];
          if (intended.length === 0) return true;
          return canServeCapabilities(intended);
        }
        const capabilities = (facts.tools ?? []).map((tool) => tool.capability);
        return canServeCapabilities(capabilities);
      };
    }
  });
}
