import { describe, expect, it } from 'vitest';
import {
  SKILL_ENTRY_PATH,
  buildSkillRevisionManifest,
  isValidSkillKey,
  skillRevisionUploadPlan,
  validateSkillRevisionDraft,
  type SkillRevisionDraftValues
} from '@keeco/plugins/skills/client/skillRevisionDraft';

function draft(overrides: Partial<SkillRevisionDraftValues> = {}): SkillRevisionDraftValues {
  return {
    instruction: '# 指令\n按输入整理输出。',
    inputSchema: '{"type":"object"}',
    outputSchema: '{"type":"object"}',
    pluginKeys: [],
    operations: ['invoke'],
    assets: [],
    ...overrides
  };
}

describe('validateSkillRevisionDraft 域规则镜像', () => {
  it('接受最小合法草稿', () => {
    expect(validateSkillRevisionDraft(draft())).toBeUndefined();
  });

  it('拒绝空指令与非法 Schema JSON', () => {
    expect(validateSkillRevisionDraft(draft({ instruction: '' }))).toContain('SKILL.md');
    expect(validateSkillRevisionDraft(draft({ inputSchema: '{oops}' }))).toContain('输入 Schema');
    expect(validateSkillRevisionDraft(draft({ outputSchema: '' }))).toContain('输出 Schema');
  });

  it('operations 至少一个且必须匹配 normalized identifier', () => {
    expect(validateSkillRevisionDraft(draft({ operations: [] }))).toContain('操作');
    expect(validateSkillRevisionDraft(draft({ operations: ['Invoke'] }))).toContain('操作名');
    expect(
      validateSkillRevisionDraft(draft({ operations: ['classify', 'render'] }))
    ).toBeUndefined();
  });

  it('pluginKeys 沿同一标识符规则', () => {
    expect(validateSkillRevisionDraft(draft({ pluginKeys: ['web_search.read'] }))).toBeUndefined();
    expect(validateSkillRevisionDraft(draft({ pluginKeys: ['WebSearch'] }))).toContain(
      '插件依赖键'
    );
  });

  it('资产路径必须唯一、格式合法且不得占用入口路径', () => {
    const base = draft({
      assets: [
        { path: 'references/notes.md', kind: 'reference', mediaType: 'text/markdown', content: 'x' }
      ]
    });
    expect(validateSkillRevisionDraft(base)).toBeUndefined();
    expect(
      validateSkillRevisionDraft(
        draft({
          assets: [
            {
              path: SKILL_ENTRY_PATH,
              kind: 'reference',
              mediaType: 'text/markdown',
              content: 'x'
            }
          ]
        })
      )
    ).toContain('重复');
    expect(
      validateSkillRevisionDraft(
        draft({
          assets: [
            { path: '../escape.md', kind: 'reference', mediaType: 'text/markdown', content: 'x' }
          ]
        })
      )
    ).toContain('不合法');
  });

  it('媒体类型必须落在资产种类的白名单内', () => {
    expect(
      validateSkillRevisionDraft(
        draft({
          assets: [
            { path: 'scripts/run.py', kind: 'code', mediaType: 'text/x-python', content: 'x' }
          ]
        })
      )
    ).toBeUndefined();
    expect(
      validateSkillRevisionDraft(
        draft({
          assets: [
            { path: 'scripts/run.py', kind: 'code', mediaType: 'application/json', content: 'x' }
          ]
        })
      )
    ).toContain('白名单');
    expect(
      validateSkillRevisionDraft(
        draft({
          assets: [
            {
              path: 'references/notes.json',
              kind: 'reference',
              mediaType: 'application/json',
              content: 'x'
            }
          ]
        })
      )
    ).toBeUndefined();
  });

  it('拒绝超限的指令与资产行数/体积', () => {
    expect(validateSkillRevisionDraft(draft({ instruction: 'x'.repeat(64 * 1024 + 1) }))).toContain(
      '指令正文'
    );
    expect(
      validateSkillRevisionDraft(
        draft({
          assets: Array.from({ length: 64 }, (_, index) => ({
            path: `references/n${index}.md`,
            kind: 'reference' as const,
            mediaType: 'text/markdown',
            content: 'x'
          }))
        })
      )
    ).toContain('资产数量');
  });
});

describe('buildSkillRevisionManifest 闭包组装', () => {
  it('入口指令 + 上传摘要组成 manifest v2，schema 摘要取自上传通道', () => {
    const values = draft({
      pluginKeys: ['kb.read'],
      operations: ['summarize'],
      assets: [
        {
          path: 'scripts/render.sh',
          kind: 'code',
          mediaType: 'text/x-shellscript',
          content: 'echo'
        }
      ]
    });
    const manifest = buildSkillRevisionManifest(values, {
      instruction: { contentDigest: 'sha256:' + 'a'.repeat(64), sizeBytes: 20 },
      inputSchema: { contentDigest: 'sha256:' + 'b'.repeat(64), sizeBytes: 2 },
      outputSchema: { contentDigest: 'sha256:' + 'c'.repeat(64), sizeBytes: 2 },
      assets: [{ contentDigest: 'sha256:' + 'd'.repeat(64), sizeBytes: 5 }]
    });

    expect(manifest.schemaVersion).toBe('skill-manifest.tlaic.io/v2');
    expect(manifest.entry).toBe('SKILL.md');
    expect(manifest.inputSchemaDigest).toBe('sha256:' + 'b'.repeat(64));
    expect(manifest.assets).toEqual([
      {
        path: 'SKILL.md',
        kind: 'instruction',
        mediaType: 'text/markdown',
        contentDigest: 'sha256:' + 'a'.repeat(64),
        sizeBytes: 20
      },
      {
        path: 'scripts/render.sh',
        kind: 'code',
        mediaType: 'text/x-shellscript',
        contentDigest: 'sha256:' + 'd'.repeat(64),
        sizeBytes: 5
      }
    ]);
  });

  it('上传计划覆盖指令、双 Schema 与全部资产且保序', () => {
    const plan = skillRevisionUploadPlan(
      draft({
        assets: [
          { path: 'references/a.md', kind: 'reference', mediaType: 'text/markdown', content: 'A' }
        ]
      })
    );
    expect(plan.map((item) => item.mediaType)).toEqual([
      'text/markdown',
      'application/json',
      'application/json',
      'text/markdown'
    ]);
  });
});

describe('isValidSkillKey', () => {
  it('沿 normalized identifier 规则', () => {
    expect(isValidSkillKey('tl-claw.weekly-digest')).toBe(true);
    expect(isValidSkillKey('Weekly')).toBe(false);
    expect(isValidSkillKey('')).toBe(false);
  });
});
