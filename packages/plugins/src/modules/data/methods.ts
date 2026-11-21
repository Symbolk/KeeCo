import { z } from 'zod';
import type { PersonalSkillOwner } from '@keeco/skills';
import type { DataInvocation } from './contracts.js';
export const dataMethodSchemas = {
  'data.methods.search': z.strictObject({
    query: z.string().max(500).default(''),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(100).default(20)
  }),
  'data.methods.read': z.strictObject({ skillId: z.string().uuid() })
};
export type DataMethodTool = keyof typeof dataMethodSchemas;
export const dataMethodDescriptions: Record<DataMethodTool, string> = {
  'data.methods.search':
    '搜索当前账号在共享技能所有者中已保存的方法名称与描述，返回权威 skillId 和版本；不创建插件私有技能库。',
  'data.methods.read':
    '读取本人已保存方法的当前版本，返回参考材料；读取不自动绑定技能、不提升工具权限。保存/更新请发现 skill_creator_catalog/create/read/revise/test/prepare_publication 并遵守宿主准入流程。'
};
export async function dataMethods(
  owner: PersonalSkillOwner<DataInvocation>,
  inv: DataInvocation,
  tool: DataMethodTool,
  raw: unknown
) {
  inv.signal.throwIfAborted();
  if (tool === 'data.methods.search') return owner.search(inv, dataMethodSchemas[tool].parse(raw));
  const value = await owner.read(inv, dataMethodSchemas[tool].parse(raw).skillId);
  inv.signal.throwIfAborted();
  return { ...value, trust: 'reference-material', executionBindingChanged: false };
}
