import { z } from 'zod';

const parametersSchema = z
  .object({
    part: z.literal('index'),
    offset: z.number().int().nonnegative().optional(),
    limit: z.number().int().min(1).max(50).optional()
  })
  .strict();

const resultSchema = z
  .object({
    part: z.literal('index'),
    rangeUnit: z.literal('entries'),
    offset: z.number().int().nonnegative(),
    calls: z
      .array(
        z
          .object({
            callId: z.string().min(1),
            tool: z.string().min(1),
            recordedAt: z.string().datetime(),
            goalEvidenceEligible: z.boolean(),
            goalObservationEligible: z.boolean().optional()
          })
          .strict()
      )
      .max(50),
    nextOffset: z.number().int().nonnegative().nullable()
  })
  .strict();

/** A persisted index is metadata, never a content readback or memory copy. */
export function validateAgentResultIndex(parameters: unknown, value: unknown): void {
  const input = parametersSchema.parse(parameters);
  const result = resultSchema.parse(value);
  const offset = input.offset ?? 0;
  const limit = input.limit ?? 20;
  if (
    result.offset !== offset ||
    result.calls.length > limit ||
    (result.nextOffset !== null &&
      (result.calls.length !== limit || result.nextOffset !== offset + limit)) ||
    new Set(result.calls.map((call) => call.callId)).size !== result.calls.length
  )
    throw new Error('tool_result_index_invalid');
}
