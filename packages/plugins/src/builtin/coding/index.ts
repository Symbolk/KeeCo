import { loadAuthoringSkill } from '@keeco/authoring-guidance';
import { SkillError, upsertInstructionSkill, type SkillService } from '@keeco/skills';
import type { Context, Plugin } from '@keeco/cordis';

export const CODING_SKILL_ACTOR = 'system:coding-skills';
export interface CodingSkillDefinition {
  key: string;
  name: string;
  description: string;
  version: string;
  instruction: string;
}
const definitions = [
  [
    'coding-requirements',
    '编程需求分析',
    '从项目文件和用户目标整理需求、边界、实施步骤与验收条件。'
  ],
  [
    'coding-development',
    '代码开发与验证',
    '按文件版本实现和修复代码，使用真实测试及执行回执验证结果。'
  ],
  ['coding-git', 'Git 版本管理', '核对分支、变更和暂存范围，在当前授权下执行版本管理。'],
  ['coding-review', '代码审查', '只读审查指定变更，沿调用链和测试验证可定位的缺陷。']
] as const;
/** Source assets are shipped with this package; source and dist use the same verified documents. */
export const codingSkillDefinitions: readonly CodingSkillDefinition[] = definitions.map(
  ([key, name, description]) => {
    const skill = loadAuthoringSkill(
      new URL(`../../../src/builtin/coding/skills/${key}/SKILL.md`, import.meta.url),
      key
    );
    return {
      key: `builtin.coding.${key}`,
      name,
      description,
      version: skill.version,
      instruction: skill.instruction
    };
  }
);
export interface CodingSkillsCatalog {
  ensure(tenantId: string): Promise<void>;
}
declare module '@keeco/cordis' {
  interface Context {
    codingSkills: CodingSkillsCatalog;
  }
}

/** Catalog materialization only. The normal skill publication/binding owners resolve every run. */
export function createCodingSkillsPlugin(
  service: SkillService,
  skills = codingSkillDefinitions
): Plugin.Object {
  return {
    name: 'keeco-coding-skills',
    provide: ['codingSkills'],
    apply(ctx: Context) {
      let active = true;
      const pending = new Map<string, Promise<void>>();
      const available = () => {
        if (!active) throw new SkillError('skill_unavailable', '编程技能目录已停用。');
      };
      ctx.provide('codingSkills', {
        async ensure(tenantId) {
          available();
          const current = pending.get(tenantId);
          if (current) return current;
          const work = (async () => {
            for (const definition of skills) {
              available();
              try {
                await upsertInstructionSkill(service, {
                  tenantId,
                  actor: CODING_SKILL_ACTOR,
                  key: definition.key,
                  name: definition.name,
                  description: definition.description,
                  instruction: definition.instruction
                });
              } catch (error) {
                // An archived/revoked entry or a user-owned key remains unchanged.
                if (!(error instanceof SkillError) || error.code !== 'skill_key_conflict')
                  throw error;
              }
            }
            available();
          })().finally(() => {
            if (pending.get(tenantId) === work) pending.delete(tenantId);
          });
          pending.set(tenantId, work);
          return work;
        }
      });
      ctx.effect(() => async () => {
        active = false;
        await Promise.allSettled(pending.values());
      });
    }
  };
}
