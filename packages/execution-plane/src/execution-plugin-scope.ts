import type { Context, Plugin } from 'cordis';
import type { ExecutionReceipt } from '@keeco/contracts';
import {
  PLUGIN_CAPABILITY_PREFIX,
  type ExecutionRuntimeContext,
  type ExecutionTarget,
  type InvocationContext
} from '@keeco/agent-runtime';

/**
 * Cordis-native execution-side composition for the trusted plugin surface
 * (docs/plans/2026-09-24-plugin-revision-cordis-design.md): every plugin
 * capability dispatch composes its own isolated Fiber subtree under the
 * application root, scoped by the sealed binding digest, and disposes it
 * after the attempt with an owner-confirmed release receipt.
 *
 * Boundary honesty: this scope owns COMPOSITION and LIFECYCLE only. Durable
 * resource owners (Office compute host, installed-MCP owners) keep owning
 * their resources; the effect receipt proves the per-execution surface was
 * torn down, and a failed release is a visible event (F4), never a silent
 * one. Authorization still comes from the sealed binding and the binding
 * authority — the scope adds no second authority.
 */

export interface ExecutionScopeEvent {
  readonly kind: 'composed' | 'released' | 'release_failed';
  readonly scope: string;
  readonly capabilityId: string;
  readonly message?: string;
}

export interface ExecutionScopedTargetOptions {
  /** Application composition root (API runtime or worker root Context). */
  root: Context;
  /** The plugin target executing the operation (unchanged authority). */
  inner: ExecutionTarget;
  onScopeEvent?: (event: ExecutionScopeEvent) => void;
}

export function createExecutionScopedTarget(
  options: ExecutionScopedTargetOptions
): ExecutionTarget {
  const { root, inner } = options;
  const emit = (event: ExecutionScopeEvent): void => {
    options.onScopeEvent?.(event);
  };
  const failureText = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause);

  return {
    id: inner.id,
    kind: inner.kind,
    trusted: inner.trusted,
    canExecute: (capabilityId) => inner.canExecute(capabilityId),
    describeCapability: (capabilityId) => inner.describeCapability(capabilityId),
    async execute(command, runtime?: ExecutionRuntimeContext): Promise<ExecutionReceipt> {
      // Model calls and binding-free calls carry no plugin surface: they pass
      // through untouched — only sealed plugin capabilities get a scope.
      const invocation = command.input['invocation'] as InvocationContext | undefined;
      const digest = invocation?.bindingDigest ?? null;
      if (!command.capabilityId.startsWith(PLUGIN_CAPABILITY_PREFIX) || !digest) {
        return inner.execute(command, runtime);
      }
      const scopeName = `execution.${digest.replace(/^sha256:/, '').slice(0, 24)}`;
      const scope = root.isolate(scopeName);
      let released = false;
      const mount: Plugin = {
        name: 'keeco-execution-plugin-scope',
        apply(ctx) {
          // Composition bookkeeping owned by this Fiber; real resources stay
          // with their durable owners. Disposal must confirm the receipt.
          ctx.effect(
            () => () => {
              released = true;
            },
            'execution-plugin-surface'
          );
        }
      };
      const fiber = scope.plugin(mount);
      emit({ kind: 'composed', scope: scopeName, capabilityId: command.capabilityId });
      let receipt: ExecutionReceipt | null = null;
      let invocationFailure: unknown;
      try {
        receipt = await inner.execute(command, runtime);
      } catch (cause) {
        invocationFailure = cause;
      }
      let releaseFailure: unknown;
      try {
        await fiber.dispose();
        if (!released) throw new Error('Execution plugin Cordis scope was not released');
        emit({ kind: 'released', scope: scopeName, capabilityId: command.capabilityId });
      } catch (cause) {
        releaseFailure = cause;
        emit({
          kind: 'release_failed',
          scope: scopeName,
          capabilityId: command.capabilityId,
          message: failureText(cause)
        });
      }
      if (invocationFailure && releaseFailure)
        throw new AggregateError(
          [invocationFailure, releaseFailure],
          'Plugin operation and Cordis scope release both failed'
        );
      if (invocationFailure) throw invocationFailure;
      // A release failure AFTER a settled operation must not falsify the
      // ledger (the call already happened; failing the receipt would invite a
      // blind retry) — it stays visible through the release_failed event.
      return receipt!;
    }
  };
}
