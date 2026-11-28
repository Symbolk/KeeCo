import { z } from 'zod';

export const contextCategoryKeys = [
  'messages',
  'systemTools',
  'mcpTools',
  'skills',
  'systemPrompt',
  'other'
] as const;
export type ContextCategory = (typeof contextCategoryKeys)[number];
const weight = z.number().int().nonnegative().safe();

/** Text/schema proportions are estimates of token shares, never billed usage. */
export const modelContextStatisticsSchema = z.object({
  version: z.literal(1),
  precision: z.literal('estimate'),
  method: z.literal('utf8-json-bytes'),
  categories: z.object({
    messages: weight,
    systemTools: weight,
    mcpTools: weight,
    skills: weight,
    systemPrompt: weight,
    other: weight
  }),
  unmeasuredMedia: z.boolean()
});
export type ModelContextStatistics = z.infer<typeof modelContextStatisticsSchema>;

export const sessionContextStatisticsSchema = z.object({
  latest: z
    .object({
      modelName: z.string().nullable(),
      observedAt: z.string().nullable(),
      statistics: modelContextStatisticsSchema.nullable()
    })
    .nullable(),
  cache: z.object({
    precision: z.literal('reported'),
    reportedCalls: weight,
    eligibleCalls: weight,
    inputTokens: weight,
    readTokens: weight,
    hitRate: z.number().min(0).max(1).nullable()
  })
});
export type SessionContextStatistics = z.infer<typeof sessionContextStatisticsSchema>;
