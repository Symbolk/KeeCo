import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { InMemoryDocumentStore } from '@keeco/document';
import { newEntityId } from '@keeco/ids';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { artifactsSkillAccess } from '@keeco/execution-plane';
import { InMemorySkillStore, SkillService } from '@keeco/skills';
import { pluginKeyEnabled } from '@keeco/plugins/composition';
import {
  OFFICE_SKILL_ACTOR,
  createOfficePlugin,
  docxStructureFailures,
  officeSkillDefinitions,
  officeSkillEvaluationTasks,
  pptStructureFailures,
  xlsxStructureFailures
} from '@keeco/plugins/builtin/office';
import {
  DOCX_AUTHORING_GUIDANCE,
  OFFICE_TOOLS,
  PPTX_INSERT_SLIDE_GUIDANCE
} from '../packages/plugins/src/builtin/office/service/src/tools.js';

const officePluginOptions = {
  store: new InMemoryDocumentStore(),
  attachments: {
    async read() {
      throw new Error('unused');
    },
    async publish(_actor: unknown, id: string, name: string) {
      return { id, name };
    }
  },
  installationAuthorizer: { authorize: async () => true }
};

function officeSkills() {
  const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
  const service = new SkillService(
    new InMemorySkillStore(),
    undefined,
    artifactsSkillAccess(artifacts)
  );
  return { artifacts, service };
}

it('publishes Office skills with reference files and plugin keys', async () => {
  const { artifacts, service } = officeSkills();
  const tenantId = newEntityId();
  const ctx = new Context();
  const fiber = ctx.plugin(
    createOfficePlugin({ ...officePluginOptions, skills: service, skillArtifacts: artifacts })
  );
  await fiber;
  try {
    await ctx.officeSkills.ensure(tenantId);
    await ctx.officeSkills.ensure(tenantId);
    const skills = await service.listSkills(tenantId);
    expect(skills).toHaveLength(officeSkillDefinitions.length);
    expect(skills.map((skill) => skill.key).sort()).toEqual(
      officeSkillDefinitions.map((skill) => skill.key).sort()
    );
    const report = skills.find((skill) => skill.key === 'builtin.office.report-pptx')!;
    expect(report.createdBy).toBe(OFFICE_SKILL_ACTOR);
    expect(report.latestRevisionNumber).toBe(1);
    const revision = await service.getRevision(tenantId, report.latestRevisionId!);
    expect(revision.manifest).toMatchObject({
      pluginKeys: ['keeco-office'],
      entry: 'SKILL.md'
    });
    const layouts = await service.readInstruction(tenantId, report.latestRevisionId!, {
      path: 'references/layouts.md'
    });
    expect(layouts.text).toContain('bullets');
    expect(layouts.text).toContain('picture');
    expect(layouts.text).toContain('新文稿不要请求这些名称');
    expect((await service.readInstruction(tenantId, report.latestRevisionId!)).text).toContain(
      'generatepage'
    );
    const guide = skills.find((skill) => skill.key === 'builtin.office.theme-guide')!;
    expect((await service.readInstruction(tenantId, guide.latestRevisionId!)).text).toContain(
      'rearrangeTheme'
    );
    const scenes = await service.readInstruction(tenantId, guide.latestRevisionId!, {
      path: 'references/scenes.md'
    });
    expect(scenes.text).toContain('briefing');
    expect(scenes.text).toContain('内容模板不能带 `variant`');
    expect((await service.readInstruction(tenantId, guide.latestRevisionId!)).text).toContain(
      '用户选了非默认配色时带上该 `variant`'
    );
    const fromTemplate = skills.find((skill) => skill.key === 'builtin.office.template-pptx')!;
    expect(
      (await service.readInstruction(tenantId, fromTemplate.latestRevisionId!)).text
    ).toContain('preserveTemplate');
    const pages = await service.readInstruction(tenantId, fromTemplate.latestRevisionId!, {
      path: 'references/pages.md'
    });
    expect(pages.text).toContain('周报');
    const notice = skills.find((skill) => skill.key === 'builtin.office.official-doc')!;
    expect((await service.readInstruction(tenantId, notice.latestRevisionId!)).text).toContain(
      '发文字号'
    );
  } finally {
    await fiber.dispose();
  }
});

it('stops publishing Office skills after the plugin is disposed', async () => {
  const { artifacts, service } = officeSkills();
  const ctx = new Context();
  const fiber = ctx.plugin(
    createOfficePlugin({ ...officePluginOptions, skills: service, skillArtifacts: artifacts })
  );
  await fiber;
  const catalog = ctx.officeSkills;
  await fiber.dispose();
  await expect(catalog.ensure(newEntityId())).rejects.toThrow('停用');
});

it('keeps Office tool descriptions on parameter contracts', () => {
  expect(DOCX_AUTHORING_GUIDANCE).not.toContain('For a long Word report');
  expect(DOCX_AUTHORING_GUIDANCE).toContain('replaceExisting');
  expect(PPTX_INSERT_SLIDE_GUIDANCE).toContain('Never drop content');
  expect(PPTX_INSERT_SLIDE_GUIDANCE).not.toContain('steps 4');
  expect(PPTX_INSERT_SLIDE_GUIDANCE).toContain(
    'A shipped theme accepts only the layouts in that file'
  );
  expect(PPTX_INSERT_SLIDE_GUIDANCE).not.toContain('Use layout "bullets"');
  const listthemes = OFFICE_TOOLS.find((tool) => tool.name === 'listthemes');
  expect(listthemes?.description).toContain('docx');
  expect(listthemes?.description).toContain('content template');
  const create = OFFICE_TOOLS.find((tool) => tool.name === 'create');
  expect(create?.description).toContain('Optional variant recolors a shipped theme');
});

it('defines evaluation tasks for three formats with and without templates', () => {
  for (const format of ['pptx', 'docx', 'xlsx']) {
    expect(officeSkillEvaluationTasks.some((task) => task.format === format && task.template)).toBe(
      true
    );
    expect(
      officeSkillEvaluationTasks.some((task) => task.format === format && !task.template)
    ).toBe(true);
  }
  expect(new Set(officeSkillEvaluationTasks.map((task) => task.format))).toEqual(
    new Set(['pptx', 'docx', 'xlsx'])
  );
  expect(officeSkillEvaluationTasks.some((task) => task.template)).toBe(true);
  expect(officeSkillEvaluationTasks.some((task) => !task.template)).toBe(true);
  expect(
    pptStructureFailures({
      plannedPages: 2,
      pages: [
        { title: '结论', body: '依据', overflow: false },
        { title: '', body: '', overflow: false }
      ]
    })
  ).toEqual(['第 2 页为空']);
  expect(
    docxStructureFailures({
      plannedHeadings: ['方案'],
      blocks: [
        { style: 'Title', text: '方案' },
        { style: 'Normal', text: '正文' }
      ]
    })
  ).toEqual([]);
  expect(
    xlsxStructureFailures({
      formulas: [{ cell: 'B3', formula: '=SUM(B2)', recalculated: 10 }],
      expected: [{ cell: 'B3', value: 10 }],
      overwrittenFormulaCells: []
    })
  ).toEqual([]);
});

it('rejects fixed numeric values masquerading as successfully recalculated formulas', () => {
  expect(
    xlsxStructureFailures({
      formulas: [{ cell: 'B4', formula: '', recalculated: 75 }],
      expected: [{ cell: 'B4', value: 75 }],
      overwrittenFormulaCells: []
    })
  ).toEqual(['B4 缺少公式']);
});

it('treats an explicit runtime-control disable as pluginKeys unsatisfied', async () => {
  const rows = new Map<string, { enabled: number; phase: string }>([
    ['keeco-office', { enabled: 0, phase: 'idle' }]
  ]);
  const query = async (_sql: string, values: readonly string[]) => {
    const row = rows.get(values[1]!);
    return row ? [row] : [];
  };
  expect(await pluginKeyEnabled(query, 'workspace', 'keeco-office')).toBe(false);
  expect(await pluginKeyEnabled(query, 'workspace', 'keeco-meeting')).toBe(true);
  expect(
    await pluginKeyEnabled(
      async () => {
        throw new Error('no such table: runtime_plugin_controls');
      },
      'workspace',
      'keeco-office'
    )
  ).toBe(true);
});

it('isolates per-call Office skill services and preserves the root catalog after disposal', async () => {
  const { artifacts, service } = officeSkills();
  const ctx = new Context();
  const options = { ...officePluginOptions, skills: service, skillArtifacts: artifacts };
  const root = ctx.plugin(createOfficePlugin(options));
  await root;
  try {
    const catalog = ctx.officeSkills;
    const scope = ctx.isolate('office').isolate('officeSkills');
    const call = scope.plugin(createOfficePlugin(options));
    await call;
    expect(scope.officeSkills).not.toBe(catalog);
    await call.dispose();
    expect(ctx.office.released).toBe(false);
    expect(ctx.officeSkills).toBe(catalog);
    await catalog.ensure(newEntityId());
  } finally {
    await root.dispose();
  }
});
