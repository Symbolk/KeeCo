import { z } from 'zod';
export const modelRoutingSettingsSchema = z.strictObject({
  mode: z.enum(['off', 'observe', 'auto']).default('off'),
  strategy: z.enum(['priority', 'cost']).optional(),
  candidates: z
    .array(z.string().min(1).max(2048))
    .max(32)
    .transform((keys) => [...new Set(keys)])
    .default([]),
  minimumSavingsRatio: z.number().min(0).max(1).default(0.1),
  revision: z.number().int().nonnegative().default(0)
});
export type ModelRoutingSettings = z.infer<typeof modelRoutingSettingsSchema>;
