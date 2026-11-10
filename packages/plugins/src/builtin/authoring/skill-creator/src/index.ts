import { assetLocalization, assetLocalizationShape } from '@keeco/contracts';
import { authoringExecutionSchema } from '@keeco/contracts';

import { authoringGuidance, loadAuthoringSkill } from '@keeco/authoring-guidance';
import type { Plugin } from '@keeco/cordis';
import {
  creatorDigest,
  creatorReferenceMaterials,
  type CreatorContribution
} from '@keeco/creator-runtime';
import { z } from 'zod';
import {
  businessSystemCapability,
  businessSystemCommand,
  businessSystemInput,
  BUSINESS_SYSTEM_INSTRUCTION
} from './business-system.js';

export const skillCreatorInput = z.strictObject({
  benchmarkPlanId: z.string().uuid().optional(),
  authoringExecution: authoringExecutionSchema.optional(),
  target: z
    .strictObject({
      skillId: z.string().uuid(),
      revisionId: z.string().uuid(),
      draftContentDigest: z.string().nullable()
    })
    .optional(),
  key: z
    .string()
    .regex(/^[a-z][a-z0-9._-]{0,63}$/)
    .default('skill'),
  ...assetLocalizationShape,
  name: z.string().max(200),
  description: z.string().max(2000),
  instruction: z.string().trim().min(1).max(60000),
  references: creatorReferenceMaterials.optional(),
  examples: z
    .array(
      z.strictObject({
        kind: z.enum(['normal', 'boundary']).optional(),
        input: z.string().trim().min(1).max(8000),
        expectation: z.string().trim().min(1).max(4000)
      })
    )
    .min(1)
    .max(5)
});

export const SKILL_CREATOR_INSTRUCTION =
  authoringGuidance('requirements', 'resources', 'evaluation', 'delivery') +
  '\n\n' +
  loadAuthoringSkill(new URL('../skills/skill-creator/SKILL.md', import.meta.url), 'skill-creator')
    .instruction;

export function skillCreatorContribution(): CreatorContribution {
  return {
    pin: {
      plugin: '@keeco/skill-creator',
      version: '0.1.0',
      digest: creatorDigest({
        version: '0.1.0',
        instruction: SKILL_CREATOR_INSTRUCTION,
        schema: skillCreatorInput.toJSONSchema(),
        businessSystemSchema: businessSystemInput.toJSONSchema(),
        businessSystemInstruction: BUSINESS_SYSTEM_INSTRUCTION
      }),
      configDigest: creatorDigest({ scope: 'personal' })
    },
    commands: [
      {
        name: 'skill-creator',
        title: '创建技能',
        titleEn: 'Skill Creator',
        description: '在本次对话中生成、测试并确认发布个人技能',
        capability: 'skill.create',
        instruction: SKILL_CREATOR_INSTRUCTION
      },
      businessSystemCommand
    ],
    capabilities: [
      {
        id: 'skill.create',
        schema: skillCreatorInput,
        withArtifactInstruction(input, _key, instruction) {
          return skillCreatorInput.parse({ ...input, instruction });
        },
        async create(context, input) {
          const data = skillCreatorInput.parse(input);
          return context.save({
            kind: 'skill',
            key: data.key,
            content: {
              ...(data.benchmarkPlanId ? { benchmarkPlanId: data.benchmarkPlanId } : {}),
              ...(data.target ? { target: data.target } : {}),
              ...(data.authoringExecution ? { authoringExecution: data.authoringExecution } : {}),
              ...assetLocalization(data),
              name:
                assetLocalization(data).name ?? assetLocalization({ name: data.name }).name ?? '',
              description:
                assetLocalization(data).description ??
                assetLocalization({ description: data.description }).description ??
                '',
              instruction: data.instruction,
              ...(data.references ? { references: data.references } : {})
            },
            dependencies: [],
            examples: data.examples
          });
        }
      },
      businessSystemCapability
    ]
  };
}

export function createSkillCreatorPlugin(
  contribution: CreatorContribution = skillCreatorContribution()
): Plugin.Object {
  return {
    name: 'keeco-skill-creator',
    inject: ['creatorRegistry'],
    apply(ctx) {
      ctx.effect(
        () => ctx.creatorRegistry.registry.register(contribution),
        'skill-creator-contribution'
      );
    }
  };
}

export * from './domain.js';
