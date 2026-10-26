import { z } from 'zod';
export const modelRoutingSettingsSchema = z.strictObject({
  mode: z.enum(['off', 'observe', 'auto']).default('off'),
  candidates: z.array(z.string().min(1).max(256)).max(32).default([]),
  minimumSavingsRatio: z.number().min(0).max(1).default(0.1),
  revision: z.number().int().nonnegative().default(0)
});
export type ModelRoutingSettings = z.infer<typeof modelRoutingSettingsSchema>;
