import type { Plugin } from '@keeco/cordis';
import {
  creatorDigest,
  creatorRepairBudget,
  CreatorError,
  type CreatorContribution
} from '@keeco/creator-runtime';
import { agentCreatorInput } from './input.js';
export { agentCreatorInput } from './input.js';

// No import of Skill Creator: the dependency is a versioned capability contract.
export const AGENT_CREATOR_INSTRUCTION = `在当前会话创建可使用的智能体，全程不跳转创建页面或另开会话。
面向用户说明正在完成的工作和真实结果，例如“正在保存技能草稿”或“测试未通过，已保留草稿”。需要说明调用来源时使用插件的展示名称和操作名称；不要在普通回复中罗列内部函数标识，也不要机械翻译工具名称。
按智能体创建流程确定名称、用途、指令、个人模型和需要的能力，查询实际可用技能及工具。
没有可用模型时省略 modelId，先保存完整内容和技能草稿；请用户在本会话选择模型，再 revise 同一任务并测试，不得编造模型 ID。
有适合的技能就复用；缺失或明显不合适时主动生成 newSkills 的完整指令和测试样例。
不要让用户先去创建技能，也不要求用户再次输入 /skill-creator。Agent Creator 会调用 Skill Creator 创建这些依赖。
以目录返回的 supported 能力为准；只有运行环境支持时才选择已授权插件/MCP、工作流和沙箱配置，不得伪造资源 ID、授权或可用性。
提交草稿后测试全部新技能及智能体；测试失败时宿主会自动调用对应优化插件修复并复测，无需用户输入优化命令；以真实回执为准。
准备一次包含智能体和本次新建技能的个人发布确认。只由用户确认发布；模型不能代批。
自动优化每项产物最多一次、每任务最多两次，每次最多 11 次模型调用、输入额度按固定模型上下文容量预留（容量不得超过 100 万），单次输出上限 ${creatorRepairBudget.maxOutputTokens} tokens，实际用量按调用回执结算、总时限两分钟。已达上限或预算不可核验时说明并保留草稿，不自行循环修订测试。
prepare_publication 已在会话内生成发布确认卡。成功后立即结束本轮回复，告知用户使用该卡片；不要再调用 session.question 询问是否发布，也不要再次 create 或 prepare。
发布成功后留在本会话提供试用。部分失败时说明哪些已完成，继续恢复，不重复创建已完成的资源。`;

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
              name: data.name,
              description: data.description,
              instruction: data.instruction,
              modelId: data.modelId,
              existingSkillIds: data.existingSkillIds,
              pluginSelections: data.pluginSelections,
              sandbox: data.sandbox,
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
