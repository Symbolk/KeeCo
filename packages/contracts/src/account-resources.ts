import { z } from 'zod';

export const accountResourceActionSchema = z.enum([
  'catalog',
  'summary',
  'model',
  'agent',
  'result',
  'cancel',
  'approval'
]);

export const accountResourceRequestSchema = z.strictObject({
  connectionId: z.string().min(1).max(200),
  input: z.record(z.string(), z.unknown()).default({})
});

export const accountResourceCommandSchema = accountResourceRequestSchema.extend({
  action: accountResourceActionSchema
});

export const accountResourceResultSchema = z.strictObject({
  status: z.number().int().min(200).max(599),
  body: z.json()
});

export type AccountResourceCommand = z.infer<typeof accountResourceCommandSchema>;
export type AccountResourceResult = z.infer<typeof accountResourceResultSchema>;
