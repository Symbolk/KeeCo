import { z } from 'zod';

/** A built-in task method, not a tool/permission grant or arbitrary instructions. */
export const sessionOfficeScenarioSchema = z.strictObject({
  id: z.enum(['document', 'research', 'analysis', 'meeting', 'project', 'presentation']),
  revision: z.literal(1)
});
export type SessionOfficeScenario = z.infer<typeof sessionOfficeScenarioSchema>;
