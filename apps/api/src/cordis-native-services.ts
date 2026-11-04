import { AsyncLocalStorage } from 'node:async_hooks';
import type { InvocationContext, ModelClient } from '@keeco/agent-runtime';
import { GovernedLlmAdapter, type HarnessMountRequest } from '@keeco/execution-plane';
import type { Plugin } from '@keeco/cordis';
import type {
  ApprovalService,
  ToolExecutionInput,
  ToolExecutionToken,
  ToolRuntime
} from '@keeco/harness/runtime/tools';
import type { LlmRuntime } from '@keeco/harness/runtime/models';

/** Authority exists only during an admitted tool call; package arguments cannot mint it. */
export const nativeInvocation = new AsyncLocalStorage<{
  invocation: InvocationContext;
  installationId: string;
  publicationId: string;
  signal: AbortSignal;
}>();

// The outer operation executor has already verified the installation pin and acquired its lease.
const admittedTool = new AsyncLocalStorage<{
  tenantId: string;
  installationId: string;
  publicationId: string;
  input: ToolExecutionInput;
  token?: ToolExecutionToken;
}>();

export async function executeAdmittedNativeTool(
  tools: ToolRuntime,
  binding: { tenantId: string; installationId: string; publicationId: string },
  input: ToolExecutionInput
) {
  const lifetime = new AbortController();
  const call = { ...input, signal: AbortSignal.any([input.signal, lifetime.signal]) };
  try {
    return await admittedTool.run({ ...binding, input: call }, () => tools.execute(call));
  } finally {
    lifetime.abort();
  }
}

export function nativeHostServices(
  request: HarnessMountRequest,
  tenantId: string,
  client: () => ModelClient | null,
  registerCapability?: () => () => void
): readonly Plugin[] {
  return [
    {
      name: 'keeco-installed-services',
      inject: ['llm'],
      apply(ctx) {
        if (registerCapability) ctx.effect(registerCapability);
        const approval: ApprovalService = {
          check: async (execution) => {
            const scope = admittedTool.getStore();
            if (
              !scope ||
              scope.input.signal.aborted ||
              scope.tenantId !== tenantId ||
              scope.installationId !== request.installationId ||
              scope.publicationId !== request.publicationId ||
              scope.input.callId !== execution.callId ||
              scope.input.name !== execution.name ||
              scope.input.signal !== execution.signal ||
              JSON.stringify(scope.input.arguments) !== JSON.stringify(execution.arguments) ||
              execution.parent ||
              (scope.token !== undefined && scope.token !== execution.token)
            ) {
              return { kind: 'deny', reason: 'native_operation_not_admitted' };
            }
            // The registry mints this token once per dispatch. Policy rechecks may reuse it;
            // nested and replayed calls require their own admitted operation.
            scope.token = execution.token;
            return { kind: 'allow' };
          },
          request: async () => 'rejected'
        };
        ctx.provide('approval', approval);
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
