import { z } from 'zod';
import { isAbsolute } from 'node:path';
const path = z.string().refine(isAbsolute);
export const skillsBenchConfigSchema = z.strictObject({
  sourceDirectory: path,
  sourceCommit: z.string().regex(/^[a-f0-9]{40}$/),
  benchflowDirectory: path,
  benchflowCommit: z.string().regex(/^[a-f0-9]{40}$/),
  python: path,
  evidenceDirectory: path,
  profiles: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(200),
        development: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)).min(1),
        final: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)).min(1),
        repeats: z.number().int().min(1).max(5).default(1),
        minimumScore: z.number().min(0).max(1).default(1),
        budget: z.strictObject({
          maxTrials: z.number().int().min(1).max(200),
          maxModelCalls: z.number().int().min(1).max(200),
          maxCallsPerTrial: z.number().int().min(1).max(40),
          maxWallTimeMs: z.number().int().min(1000).max(1800000)
        })
      })
    )
    .max(20)
});
export type SkillsBenchConfig = z.infer<typeof skillsBenchConfigSchema>;
