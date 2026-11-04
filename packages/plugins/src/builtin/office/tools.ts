import type { ApplicationInvocation, NativeToolDispatchReference } from '@keeco/contracts';
import { z } from 'zod';
import { documentDigest } from '@keeco/document';
import {
  OFFICE_TOOLS,
  OFFICE_REPLY_GUIDANCE,
  officeOperationArgumentSchema,
  parseInvocation
} from '@keeco/office';
import { sessionToolContext } from '../tool-context.js';
import type { BuiltinToolContribution } from '../types.js';
import {
  createOfficePluginExecutorForHost,
  OFFICE_DEPLOYMENT_INSTALLATION,
  type OfficeInvocationPort
} from './executor.js';

/** The same Office service, parser and receipts used by installed plugins and the UI. */
export type OfficeNativeAuthorizer = (
  run: Parameters<BuiltinToolContribution['run']>[1],
  capability: string,
  args: Record<string, unknown>,
  native: NativeToolDispatchReference | undefined
) => Promise<Extract<ApplicationInvocation, { kind: 'agent' }>>;
export function officeBuiltinTools(
  host: OfficeInvocationPort,
  authorize?: OfficeNativeAuthorizer
): BuiltinToolContribution[] {
  const definition = createOfficePluginExecutorForHost(host).executor;
  if (!definition.inputSchema) throw new Error('office_input_schema_unavailable');
  const argumentSchema = (definition.inputSchema.properties as Record<string, unknown>)
    .arguments as Record<string, unknown>;
  return OFFICE_TOOLS.map((tool) => ({
    id: `office.${tool.name}`,
    description: `${tool.description} ${OFFICE_REPLY_GUIDANCE}`,
    schema: z
      .object({
        arguments: z
          .fromJSONSchema(
            officeOperationArgumentSchema(
              tool.name,
              argumentSchema.properties as Record<string, unknown>
            )
          )
          .superRefine((args, ctx) => {
            try {
              parseInvocation(tool.name, JSON.stringify(args));
            } catch (error) {
              ctx.addIssue({
                code: 'custom',
                message: error instanceof Error ? error.message : 'office_arguments_invalid'
              });
            }
          })
      })
      .strict(),
    sideEffect: tool.mutation ? 'idempotent' : 'none',
    async run(input, run, signal, dispatch) {
      const context = sessionToolContext(run, dispatch);
      signal?.throwIfAborted();
      const applicationArguments = { arguments: input.arguments };
      const application = await authorize?.(
        run,
        `office.${tool.name}`,
        applicationArguments,
        dispatch?.native
      );
      const key = tool.mutation
        ? `office-${documentDigest(Buffer.from(`${run.id}\0${context.callId}`)).slice(0, 40)}`
        : '';
      const result = await host.invokeWithContext(
        {
          actor: { tenantId: context.scope.tenantId, userId: context.actor.id },
          installationId: OFFICE_DEPLOYMENT_INSTALLATION,
          source: 'model',
          ...(application ? { application, applicationArguments } : {}),
          callId: context.callId,
          turnId: run.id,
          ...(signal ? { signal } : {})
        },
        tool.name,
        JSON.stringify(input.arguments),
        key
      );
      return result as Record<string, unknown>;
    }
  }));
}
