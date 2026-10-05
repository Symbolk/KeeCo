import { AsyncLocalStorage } from 'node:async_hooks';
import type { InvocationContext, ModelClient } from '@keeco/agent-runtime';
import { GovernedLlmAdapter, type HarnessMountRequest } from '@keeco/execution-plane';
import type { Plugin } from '@keeco/cordis';
import type { LlmRuntime } from '@keeco/harness/runtime/models';

/** Authority exists only during an admitted tool call; package arguments cannot mint it. */
export const nativeInvocation = new AsyncLocalStorage<{
  invocation: InvocationContext;
  installationId: string;
  publicationId: string;
  signal: AbortSignal;
}>();

export function nativeHostServices(
  request: HarnessMountRequest,
  tenantId: string,
  client: () => ModelClient | null
): readonly Plugin[] {
  return [
    {
      name: 'keeco-installed-services',
      inject: ['llm'],
      apply(ctx) {
        const adapter = new GovernedLlmAdapter(
          { keeco: { name: 'KeeCo authorized model' } },
          () => {
            const current = client();
            if (!current) throw new Error('governed model client unavailable');
            const scope = nativeInvocation.getStore();
            if (!scope) throw new Error('model calls require a governed native invocation');
            return {
              id: current.id,
              generate: (input) =>
                current.generate({
                  ...input,
                  signal: AbortSignal.any([scope.signal, ...(input.signal ? [input.signal] : [])])
                })
            };
          },
          async ({ callId, model }) => {
            const scope = nativeInvocation.getStore();
            if (
              !scope ||
              scope.signal.aborted ||
              scope.installationId !== request.installationId ||
              scope.publicationId !== request.publicationId ||
              scope.invocation.principal.tenantId !== tenantId ||
              !scope.invocation.modelIdentifier ||
              scope.invocation.modelIdentifier !== model
            )
              return null;
            return { ...scope.invocation, callId: `${scope.invocation.callId}:${callId}` };
          }
        );
        const llm = ctx.get('llm') as LlmRuntime;
        llm.registerAdapter(['keeco'], adapter);
        // The caller signal is mandatory even if package code forgets options.signal.
        ctx.on('llm/stream', async function* (_options, next) {
          const scope = nativeInvocation.getStore();
          if (!scope) throw new Error('model calls require a governed native invocation');
          scope.signal.throwIfAborted();
          yield* next();
        });
      }
    }
  ];
}
