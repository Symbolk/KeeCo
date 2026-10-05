import { z } from 'zod';

/** Human-selected operations of a real installed Cordis capability. */
export const sessionPluginSelectionSchema = z.strictObject({
  installationId: z.string().min(1),
  controlVersion: z.number().int().positive(),
  operations: z.array(z.string().min(1)).min(1).max(128)
});
export type SessionPluginSelection = z.infer<typeof sessionPluginSelectionSchema>;
