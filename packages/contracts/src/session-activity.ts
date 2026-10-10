import { z } from 'zod';
/** Read-only presentation facts. They never authorize a call or prove its outcome. */
export const sessionActivitySchema = z.strictObject({
  version: z.literal(1),
  action: z.enum([
    'generate',
    'memoryRead',
    'memoryWrite',
    'normalize',
    'ask',
    'delegate',
    'delegations',
    'resourceRead',
    'resourceLink',
    'surface',
    'knowledge',
    'skillRead',
    'skillLoad',
    'pluginLoad',
    'search',
    'webRead',
    'fileFind',
    'fileRead',
    'fileWrite',
    'command',
    'tool'
  ]),
  identity: z.string().max(500),
  name: z.string().max(200).optional(),
  toolDisplay: z
    .strictObject({
      provider: z.string().min(1).max(200),
      operation: z.string().min(1).max(100)
    })
    .optional(),
  description: z.string().max(500).optional(),
  target: z.string().max(300).optional(),
  query: z.string().max(200).optional(),
  result: z.string().max(300).optional(),
  source: z.enum(['call', 'skill', 'plugin'])
});
export type SessionActivity = z.infer<typeof sessionActivitySchema>;
