import { z } from 'zod';
import { apiCommand, apiQuery } from './client';
export const runtimePluginListSchema = z.object({
  scope: z.string(),
  canManage: z.boolean(),
  entries: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      version: z.string(),
      consequence: z.string(),
      href: z.string(),
      revision: z.number().int(),
      enabled: z.boolean(),
      active: z.boolean(),
      available: z.boolean(),
      status: z.enum(['enabled', 'disabled', 'changing', 'failed', 'unavailable'])
    })
  )
});
export type RuntimePluginView = z.infer<typeof runtimePluginListSchema>['entries'][number];
export const runtimePluginsApi = {
  list: async (signal?: AbortSignal) =>
    runtimePluginListSchema.parse(
      await apiQuery('/api/v1/plugin-market/runtime-controls', { signal })
    ),
  change: (command: {
    key: string;
    enabled: boolean;
    expectedRevision: number;
    idempotencyKey: string;
  }) => apiCommand('/api/v1/plugin-market/runtime-controls', command)
};
