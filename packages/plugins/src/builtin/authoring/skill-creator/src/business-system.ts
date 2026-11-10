import { authoringSkills } from '@keeco/authoring-guidance';
import {
  businessContractSchema,
  parseBusinessContract,
  serializeBusinessSkill
} from '@keeco/browser-use';
import type { CreatorCapability, CreatorCommand } from '@keeco/creator-runtime';
import { authoringExecutionSchema } from '@keeco/contracts';
import { z } from 'zod';

export const BUSINESS_SYSTEM_INSTRUCTION = authoringSkills.businessSystem.instruction;

export const businessSystemInput = z.strictObject({
  key: z
    .string()
    .regex(/^[a-z][a-z0-9._-]{0,63}$/)
    .default('business-web'),
  contract: businessContractSchema,
  instruction: z.string().trim().min(1).max(60000).optional(),
  authoringExecution: authoringExecutionSchema.optional(),
  examples: z
    .array(
      z.strictObject({
        kind: z.enum(['normal', 'boundary']),
        input: z.string().trim().min(1).max(8000),
        expectation: z.string().trim().min(1).max(4000)
      })
    )
    .min(2)
    .max(5)
});

export const businessSystemCommand: CreatorCommand = {
  name: 'business-system',
  title: '接入业务系统',
  titleEn: 'Connect a business system',
  description: '在会话中调试业务页面操作并保存为技能',
  capability: 'business-system.create',
  instruction: BUSINESS_SYSTEM_INSTRUCTION
};

export const businessSystemCapability: CreatorCapability = {
  id: 'business-system.create',
  schema: businessSystemInput,
  withArtifactInstruction(input, _key, instruction) {
    return businessSystemInput.parse({ ...input, instruction });
  },
  async create(context, input) {
    const data = businessSystemInput.parse(input);
    const contract = parseBusinessContract(data.contract);
    if (
      !data.examples.some((example) => example.kind === 'normal') ||
      !data.examples.some((example) => example.kind === 'boundary')
    )
      throw new Error('business_normal_and_boundary_examples_required');
    return context.invoke('skill.create', {
      key: data.key,
      name: contract.name,
      description: contract.goal,
      instruction: data.instruction ?? serializeBusinessSkill(contract),
      examples: data.examples,
      ...(data.authoringExecution ? { authoringExecution: data.authoringExecution } : {})
    });
  }
};
