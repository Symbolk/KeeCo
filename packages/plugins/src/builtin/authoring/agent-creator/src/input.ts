import { assetLocalizationShape } from '@keeco/contracts';
import { authoringExecutionSchema } from '@keeco/contracts';

import { z } from 'zod';
import { agentResearchSchema } from '@keeco/contracts';
import { creatorReferenceMaterials } from '@keeco/creator-runtime';
import { agentDerivationSourceSchema } from '@keeco/agent-platform';

const example = z.strictObject({
  kind: z.enum(['normal', 'boundary']).optional(),
  input: z.string().trim().min(1).max(8000),
  expectation: z.string().trim().min(1).max(4000)
});
export const agentCreatorInput = z.strictObject({
  sourceCandidate: agentDerivationSourceSchema.optional(),
  authoringExecution: authoringExecutionSchema.optional(),
  target: z
    .strictObject({ agentId: z.string().uuid(), expectedDraftVersion: z.number().int().positive() })
    .optional(),
  research: agentResearchSchema.optional(),
  ...assetLocalizationShape,
  name: z.string().max(200),
  description: z.string().max(2000),
  instruction: z.string().trim().min(1).max(30000),
  modelId: z.string().trim().min(1).optional(),
  existingSkillIds: z.array(z.string().min(1)).max(12).default([]),
  newSkills: z
    .array(
      z.strictObject({
        key: z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/),
        ...assetLocalizationShape,
        name: z.string().max(200),
        description: z.string().max(2000),
        instruction: z.string().trim().min(1).max(60000),
        references: creatorReferenceMaterials.optional(),
        authoringExecution: authoringExecutionSchema.optional(),
        examples: z.array(example).min(1).max(5)
      })
    )
    .max(8)
    .default([]),
  /** Authorized selections from the domain catalog; never arbitrary endpoints. */
  pluginSelections: z
    .array(
      z.strictObject({
        installationHandle: z.string().min(1),
        componentKey: z.string().min(1),
        operations: z.array(z.string().min(1)).min(1)
      })
    )
    .max(12)
    .default([]),
  sandbox: z.boolean().default(false),
  workflowId: z.string().min(1).optional(),
  examples: z.array(example).min(1).max(5)
});
