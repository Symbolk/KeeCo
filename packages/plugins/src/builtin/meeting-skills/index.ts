import { assetLocalization, type AssetLocalization } from '@keeco/contracts';
import { loadAuthoringSkill } from '@keeco/authoring-guidance';
import { SkillError, upsertInstructionSkill, type SkillService } from '@keeco/skills';
import type { Context, Plugin } from '@keeco/cordis';

export const MEETING_SKILL_ACTOR = 'system:meeting-skills';
export interface MeetingSkillDefinition extends Omit<AssetLocalization, 'name' | 'description'> {
  key: string;
  name: import('@keeco/contracts').AssetText;
  description: import('@keeco/contracts').AssetText;
  version: string;
  instruction: string;
}
const english: Record<string, readonly [string, string]> = {
  'meeting-review': [
    'Meeting notes review',
    'Compare notes with the transcript and check omissions, contradictions, attribution and unsupported conclusions.'
  ],
  'meeting-requirements': [
    'Meeting requirements analysis',
    'Extract goals, requirements, scope and acceptance criteria while distinguishing requests from suggestions.'
  ],
  'meeting-issues': [
    'Meeting issue analysis',
    'Organize symptoms, impacts, evidence, risks and hypotheses without presenting guesses as conclusions.'
  ],
  'meeting-actions': [
    'Meeting action review',
    'Extract supported commitments, owners and deadlines without creating tasks automatically.'
  ]
};
const definitions = [
  [
    'meeting-review',
    '会议纪要核对',
    '逐项核对纪要与原始转写，检查遗漏、矛盾、归属和未经证实的结论。'
  ],
  [
    'meeting-requirements',
    '会议需求分析',
    '从原文提炼目标、需求、范围与验收条件，区分明确要求和建议。'
  ],
  [
    'meeting-issues',
    '会议问题分析',
    '梳理现象、影响、原因证据、风险与待验证假设，不把推测当结论。'
  ],
  [
    'meeting-actions',
    '会议行动整理',
    '提取有依据的承诺、负责人和期限，区分待确认事项，不擅自创建任务。'
  ]
] as const;
/** Source assets are shipped with this package; source and dist use the same verified documents. */
export const meetingSkillDefinitions: readonly MeetingSkillDefinition[] = definitions.map(
  ([key, name, description]) => {
    const skill = loadAuthoringSkill(
      new URL(`../../../src/builtin/meeting-skills/skills/${key}/SKILL.md`, import.meta.url),
      key
    );
    return {
      key: `builtin.meeting.${key}`,
      ...assetLocalization({
        name: { zh: name, en: english[key]![0] },
        description: { zh: description, en: english[key]![1] }
      }),
      version: skill.version,
      instruction: skill.instruction
    };
  }
);
export interface MeetingSkillsCatalog {
  ensure(tenantId: string): Promise<void>;
}
declare module '@keeco/cordis' {
  interface Context {
    meetingSkills: MeetingSkillsCatalog;
  }
}

/** Catalog materialization only. The normal skill publication/binding owners resolve every run. */
export function createMeetingSkillsPlugin(
  service: SkillService,
  skills = meetingSkillDefinitions
): Plugin.Object {
  return {
    name: 'keeco-meeting-skills',
    provide: ['meetingSkills'],
    apply(ctx: Context) {
      let active = true;
      const pending = new Map<string, Promise<void>>();
      const available = () => {
        if (!active) throw new SkillError('skill_unavailable', '会议技能目录已停用。');
      };
      ctx.provide('meetingSkills', {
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
                  actor: MEETING_SKILL_ACTOR,
                  key: definition.key,
                  ...assetLocalization(definition),
                  name:
                    assetLocalization(definition).name ??
                    assetLocalization({ name: definition.name }).name ??
                    {},
                  description:
                    assetLocalization(definition).description ??
                    assetLocalization({ description: definition.description }).description ??
                    {},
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
