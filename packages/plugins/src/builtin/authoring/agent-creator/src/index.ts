import { assetLocalization } from '@keeco/contracts';
import { authoringGuidance, loadAuthoringSkill } from '@keeco/authoring-guidance';
import type { Plugin } from '@keeco/cordis';
import { creatorDigest, CreatorError, type CreatorContribution } from '@keeco/creator-runtime';
import { agentCreatorInput } from './input.js';
export { agentCreatorInput } from './input.js';

// No import of Skill Creator: the dependency is a versioned capability contract.
export const AGENT_CREATOR_INSTRUCTION =
  authoringGuidance('requirements', 'resources', 'evaluation', 'delivery') +
  '\n\n' +
  loadAuthoringSkill(new URL('../skills/agent-creator/SKILL.md', import.meta.url), 'agent-creator')
    .instruction;

export function agentCreatorContribution(): CreatorContribution {
  return {
    pin: {
      plugin: '@keeco/agent-creator',
      version: '0.1.0',
      digest: creatorDigest({
        version: '0.1.0',
        instruction: AGENT_CREATOR_INSTRUCTION,
        schema: agentCreatorInput.toJSONSchema()
      }),
      configDigest: creatorDigest({ scope: 'personal', skillCapability: 'skill.create' })
    },
    commands: [
      {
        name: 'agent-creator',
        title: '创建智能体',
        titleEn: 'Agent Creator',
        description: '在本次对话中创建智能体，自动补齐技能并测试发布',
        capability: 'agent.create',
        instruction: AGENT_CREATOR_INSTRUCTION
      }
    ],
    capabilities: [
      {
        id: 'agent.create',
        schema: agentCreatorInput,
        withArtifactInstruction(input, key, instruction) {
          const data = agentCreatorInput.parse(input);
          if (key === 'agent') return agentCreatorInput.parse({ ...data, instruction });
          if (!data.newSkills.some((skill) => `skill.${skill.key}` === key))
            throw new CreatorError('creator_artifact_not_found');
          return agentCreatorInput.parse({
            ...data,
            newSkills: data.newSkills.map((skill) =>
              `skill.${skill.key}` === key ? { ...skill, instruction } : skill
            )
          });
        },
        async create(context, input) {
          const data = agentCreatorInput.parse(input);
          const keys = data.newSkills.map((skill) => `skill.${skill.key}`);
          if (new Set(keys).size !== keys.length)
            throw new CreatorError('creator_skill_key_duplicate');
          for (const [index, skill] of data.newSkills.entries())
            await context.invoke('skill.create', { ...skill, key: keys[index]! });
          return context.save({
            kind: 'agent',
            key: 'agent',
            dependencies: keys,
            content: {
              ...(data.sourceCandidate ? { sourceCandidate: data.sourceCandidate } : {}),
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
              modelId: data.modelId,
              existingSkillIds: data.existingSkillIds,
              pluginSelections: data.pluginSelections,
              sandbox: data.sandbox,
              ...(data.research ? { research: data.research } : {}),
              ...(data.workflowId ? { workflowId: data.workflowId } : {})
            },
            examples: data.examples
          });
        }
      }
    ]
  };
}

export function createAgentCreatorPlugin(
  contribution: CreatorContribution = agentCreatorContribution()
): Plugin.Object {
  return {
    name: 'keeco-agent-creator',
    inject: ['creatorRegistry'],
    apply(ctx) {
      ctx.effect(
        () => ctx.creatorRegistry.registry.register(contribution),
        'agent-creator-contribution'
      );
    }
  };
}

export * from './domain.js';
export * from './spec.js';
