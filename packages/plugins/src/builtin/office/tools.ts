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
export function officeBuiltinTools(host: OfficeInvocationPort): BuiltinToolContribution[] {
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
      const key = tool.mutation
        ? `office-${documentDigest(Buffer.from(`${run.id}\0${context.callId}`)).slice(0, 40)}`
        : '';
      const result = await host.invokeWithContext(
        {
          actor: { tenantId: context.scope.tenantId, userId: context.actor.id },
          installationId: OFFICE_DEPLOYMENT_INSTALLATION,
          source: 'model',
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
