import { readdirSync, readFileSync } from 'node:fs';
import { assetLocalization, type AssetLocalization } from '@keeco/contracts';
import { loadAuthoringSkill } from '@keeco/authoring-guidance';
import {
  SkillError,
  instructionSkillDisplay,
  upsertInstructionSkill,
  type InstructionSkillArtifacts,
  type InstructionSkillFile,
  type SkillService
} from '@keeco/skills';
import type { Context } from '@keeco/cordis';

/** Retained publication identity so upgrades keep skill IDs and old revisions. */
export const OFFICE_SKILL_ACTOR = 'system:office-skills';
export const OFFICE_SKILL_PLUGIN_KEYS = ['keeco-office'] as const;

export interface OfficeSkillDefinition extends Omit<AssetLocalization, 'name' | 'description'> {
  key: string;
  slug?: string;
  name: string;
  description: string;
  version: string;
  instruction: string;
  pluginKeys: readonly string[];
  files: readonly InstructionSkillFile[];
}

const english: Record<string, readonly [string, string]> = {
  'report-pptx': [
    'Presentation report',
    'Decide the audience and one conclusion per page, then generate slides within layout capacity and check the render.'
  ],
  'word-report': [
    'Word articles and project documents',
    'Use article defaults or project document templates, write evidence-based content, and verify saved sections before delivery.'
  ],
  'excel-table': [
    'Spreadsheet table',
    'Use formulas and number formats, write only input cells, and check recalculated results.'
  ],
  'finished-check': [
    'Finished-file check',
    'Render every page and correct overflow, blank pages, style drift and inconsistent figures.'
  ],
  'theme-guide': [
    'Theme and template guide',
    'Use explicit selections or saved defaults. Preview a requested whole-theme change, then apply it. Change one slide layout directly.'
  ],
  'template-pptx': [
    'Presentation from a template',
    'Map an outline onto an existing presentation template and keep its layouts for the whole deck.'
  ],
  'official-doc': [
    'Official document',
    'Draft notices, requests and reports from the corresponding official-document templates and verify required content and formatting.'
  ]
};

const definitions = [
  [
    'report-pptx',
    '汇报型 PPT',
    '先确定受众和每页结论，再按版式容量逐页生成汇报幻灯片，并在渲染检查后交付。'
  ],
  [
    'word-report',
    'Word 文章与项目材料',
    '按用途选择文章、项目材料或报告结构，写入 Word 并核对正文与依据。'
  ],
  [
    'excel-table',
    'Excel 数据表',
    '用公式和数字格式做数据表，只写入可填写区域，并用计算引擎核对结果。'
  ],
  [
    'finished-check',
    '成品检查',
    '渲染全部页面，检查溢出、空页、样式偏离和数字不一致，并逐项修正。'
  ],
  [
    'theme-guide',
    '主题与模板引导',
    '采用明确选择或已有默认；需要选择时先预览，再生成；单页改版式直接应用。'
  ],
  ['template-pptx', '按模板生成 PPT', '把大纲写进已有演示模板的页面，全程保持模板版式。'],
  ['official-doc', '公文', '按通知、请示、报告文种选择公文模板，核对行文内容、格式及待补要素。']
] as const;

function skillFiles(key: string): InstructionSkillFile[] {
  const directory = new URL(
    `../../../src/modules/office/skills/${key}/references/`,
    import.meta.url
  );
  return readdirSync(directory)
    .filter((name) => !name.startsWith('.'))
    .sort()
    .map((name) => {
      const bytes = readFileSync(new URL(name, directory));
      const mediaType = name.endsWith('.json')
        ? 'application/json'
        : name.endsWith('.md')
          ? 'text/markdown'
          : 'text/plain';
      return { path: `references/${name}`, kind: 'reference' as const, mediaType, bytes };
    });
}

/** Source assets ship with this package; source and dist read the same files. */
export const officeSkillDefinitions: readonly OfficeSkillDefinition[] = definitions.map(
  ([key, name, description]) => {
    const skill = loadAuthoringSkill(
      new URL(`../../../src/modules/office/skills/${key}/SKILL.md`, import.meta.url),
      key
    );
    return {
      key: `builtin.office.${key}`,
      slug: skill.name,
      ...instructionSkillDisplay({
        name: [name, english[key]![0]],
        description: [description, english[key]![1]],
        tags: [
          ['办公', 'Office'],
          ['文档', 'Documents']
        ]
      }),
      version: skill.version,
      instruction: skill.instruction,
      pluginKeys: OFFICE_SKILL_PLUGIN_KEYS,
      files: skillFiles(key)
    };
  }
);

export interface OfficeSkillsCatalog {
  ensure(tenantId: string): Promise<void>;
}

declare module '@keeco/cordis' {
  interface Context {
    officeSkills: OfficeSkillsCatalog;
  }
}

/** Catalog materialization only. Binding still checks pluginKeys on each run. */
export function provideOfficeSkills(
  ctx: Context,
  service: SkillService,
  artifacts: InstructionSkillArtifacts,
  skills = officeSkillDefinitions
): void {
  let active = true;
  const pending = new Map<string, Promise<void>>();
  const available = () => {
    if (!active) throw new SkillError('skill_unavailable', 'Office 技能目录已停用。');
  };
  ctx.provide('officeSkills', {
    async ensure(tenantId) {
      available();
      const current = pending.get(tenantId);
      if (current) return current;
      const work = (async () => {
        for (const definition of skills) {
          available();
          try {
            await upsertInstructionSkill(
              service,
              {
                tenantId,
                actor: OFFICE_SKILL_ACTOR,
                key: definition.key,
                ...assetLocalization(definition),
                name:
                  assetLocalization(definition).name ??
                  assetLocalization({ name: definition.name }).name ??
                  '',
                description:
                  assetLocalization(definition).description ??
                  assetLocalization({ description: definition.description }).description ??
                  '',
                instruction: definition.instruction,
                pluginKeys: definition.pluginKeys,
                files: definition.files
              },
              artifacts
            );
          } catch (error) {
            if (!(error instanceof SkillError) || error.code !== 'skill_key_conflict') throw error;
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
