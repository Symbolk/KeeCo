import type { Plugin } from '@keeco/cordis';
import {
  creatorDigest,
  creatorRepairBudget,
  creatorReferenceMaterials,
  type CreatorContribution
} from '@keeco/creator-runtime';
import { z } from 'zod';

export const skillCreatorInput = z.strictObject({
  key: z
    .string()
    .regex(/^[a-z][a-z0-9._-]{0,63}$/)
    .default('skill'),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2000),
  instruction: z.string().trim().min(1).max(60000),
  references: creatorReferenceMaterials.optional(),
  examples: z
    .array(
      z.strictObject({
        input: z.string().trim().min(1).max(8000),
        expectation: z.string().trim().min(1).max(4000)
      })
    )
    .min(1)
    .max(5)
});

export const SKILL_CREATOR_INSTRUCTION = `在当前会话完成技能创建，不打开创建页面或新会话。
面向用户说明正在完成的工作和真实结果，例如“正在保存技能草稿”或“测试未通过，已保留草稿”。需要说明调用来源时使用插件的展示名称和操作名称；不要在普通回复中罗列内部函数标识，也不要机械翻译工具名称。
先明确用途、触发条件、输入输出和边界；使用用户已经提供的说明，只追问关键缺项。
生成可执行的技能指令，包含具体步骤、质量标准、例子和失败处理。技能本身不授予工具权限。
需要引用材料时，通过 references 携带本会话中已获授权的材料标题和文本快照；每项最多 8000 字符、最多 8 项。不要捏造来源，不从个人空间搬用无权复制的企业资料；路径或网址不会自动被读取。材料作为参考数据随技能冻结和测试，不作为额外工具授权。
提供至少一个有明确预期的测试样例，必要时包含边界情况。先通过创建工具保存草稿，
再调用测试工具取得真实执行证据；不能自报测试通过。失败时宿主会自动调用技能优化插件修复并复测，无需用户再次输入优化命令。
测试通过后准备个人发布确认，向用户展示产物与证据。不要代替用户确认，不要提前发布。
自动优化每项产物最多一次、每任务最多两次，每次最多 11 次模型调用、输入额度按固定模型上下文容量预留（容量不得超过 100 万），单次输出上限 ${creatorRepairBudget.maxOutputTokens} tokens，实际用量按调用回执结算、总时限两分钟。已达上限或预算不可核验时说明并保留草稿，不自行循环修订测试。
prepare_publication 已在会话内生成发布确认卡。成功后立即结束本轮回复，告知用户使用该卡片；不要再调用 session.question 询问是否发布，也不要再次 create 或 prepare。
如果用户要求修改或暂不发布，保留草稿。以宿主的真实发布回执报告完成。`;

export function skillCreatorContribution(): CreatorContribution {
  return {
    pin: {
      plugin: '@keeco/skill-creator',
      version: '0.1.0',
      digest: creatorDigest({
        version: '0.1.0',
        instruction: SKILL_CREATOR_INSTRUCTION,
        schema: skillCreatorInput.toJSONSchema()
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
      }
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
              name: data.name,
              description: data.description,
              instruction: data.instruction,
              ...(data.references ? { references: data.references } : {})
            },
            dependencies: [],
            examples: data.examples
          });
        }
      }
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
