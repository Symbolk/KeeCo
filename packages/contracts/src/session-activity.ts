import { compatibleTextSchema, assetLocalizationShape } from './asset-localization.js';
import { z } from 'zod';
/** Evidence captured by the run owner; never resolved against today's skill catalog. */
export const skillActivationSnapshotSchema = z.strictObject({
  skillId: z.string().min(1),
  revisionId: z.string().min(1),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  characters: z.number().int().nonnegative(),
  placement: z.enum(['instructions', 'reference']),
  stage: z.enum(['registered', 'model-input'])
});
export type SkillActivationSnapshot = z.infer<typeof skillActivationSnapshotSchema>;
/** Read-only presentation facts. They never authorize a call or prove its outcome. */
export const sessionActivitySchema = z.strictObject({
  ...assetLocalizationShape,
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
  name: compatibleTextSchema(200).optional(),
  toolDisplay: z
    .strictObject({
      ...assetLocalizationShape,
      provider: compatibleTextSchema(200),
      operation: compatibleTextSchema(100)
    })
    .optional(),
  description: compatibleTextSchema(8000).optional(),
  target: z.string().max(300).optional(),
  query: z.string().max(200).optional(),
  result: z.string().max(300).optional(),
  source: z.enum(['call', 'skill', 'plugin']),
  skillSnapshot: skillActivationSnapshotSchema.optional()
});
/** Semantic actions for native project discovery and source reads, including historical calls. */
export function projectFileActivity(identity: string): 'fileRead' | 'fileFind' | undefined {
  switch (identity) {
    case 'project.files.read':
      return 'fileRead';
    case 'project.files.list':
    case 'project.files.glob':
    case 'project.files.search':
      return 'fileFind';
    default:
      return undefined;
  }
}
export type SessionActivity = z.infer<typeof sessionActivitySchema>;
