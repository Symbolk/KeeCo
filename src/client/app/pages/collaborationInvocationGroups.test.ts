import { describe, expect, it } from 'vitest';
import {
  buildCollaborationProcessStream,
  collectKnownArtifacts,
  invocationAction,
  invocationPluginName
} from './collaborationInvocationGroups';
import type { PlatformJsonValue } from '@keeco/shared/api';
import type { CollaborationRunInvocationItem } from './collaborationRunActivityItems';

function item(
  operation: string,
  options: {
    id?: string;
    kind?: CollaborationRunInvocationItem['kind'];
    subject?: string;
    title?: string;
    startedAt?: string;
    output?: PlatformJsonValue;
  } = {}
): CollaborationRunInvocationItem {
  return {
    id: options.id ?? operation,
    kind: options.kind ?? 'tool',
    title: options.title ?? operation,
    detail: '',
    status: 'succeeded',
    stepId: 'step-1',
    agentName: 'KeeCo',
    turn: 1,
    activity: {
      activityId: options.id ?? operation,
      kind: options.kind ?? 'tool',
      status: 'succeeded',
      subject: options.subject ?? 'KeeCo-Office',
      title: options.title,
      operation,
      output: options.output,
      startedAt: options.startedAt
    }
  };
}

describe('invocationAction', () => {
  it('distinguishes saved source from actual execution and export in a code workflow', () => {
    const steps = ['create', 'inspect', 'read_files', 'execute', 'export'].map((operation) =>
      invocationAction(
        item(`tool_f015345679abcdef_code_project_${operation}`, {
          subject: '代码工作区',
          output: { name: 'workday-scheduler', projectId: 'project-1' }
        })
      )
    );
    expect(steps.map((step) => step.verb)).toEqual([
      '创建项目',
      '查看项目',
      '阅读源码',
      '执行命令',
      '导出项目'
    ]);
    expect(steps.map((step) => step.family)).toEqual(['write', 'read', 'read', 'run', 'write']);
    expect(
      invocationAction({
        ...item('code_project_execute', { output: { code: 'execution_pending' } }),
        status: 'failed'
      }).outcome
    ).toBe('执行仍在进行或需要核对结果');
  });

  it('uses one verb-plus-object grammar for Office, skills, and plugins', () => {
    expect(
      invocationAction(
        item('office_inspect', {
          output: { documentId: 'doc-1', format: 'pptx', result: { title: '季度报告' } }
        })
      )
    ).toEqual({
      family: 'read',
      verb: '阅读',
      artifact: '季度报告',
      documentId: 'doc-1',
      sourceUrl: undefined,
      outcome: undefined,
      label: '阅读 季度报告'
    });
    expect(
      invocationAction(item('load', { kind: 'skill', subject: 'brainstorming' }))
    ).toMatchObject({ family: 'skill', verb: '加载', artifact: 'brainstorming' });
    // The plugin names its span; the inner row does not repeat it as the object.
    expect(
      invocationAction(item('read_pull_request', { kind: 'plugin', subject: 'github' }))
    ).toMatchObject({ family: 'read', verb: '阅读', artifact: undefined });
  });

  it('uses the same verbs for canonical plugin operations recorded by the backend', () => {
    expect(invocationAction(item('open')).verb).toBe('打开');
    expect(invocationAction(item('transact')).verb).toBe('写入');
    expect(invocationAction(item('inspect')).verb).toBe('阅读');
    expect(invocationAction(item('export')).verb).toBe('导出');
    expect(invocationAction(item('tool_f015345679abcdef_inspect')).verb).toBe('阅读');
    expect(invocationAction(item('tool_f015345679abcdef_transact')).verb).toBe('写入');
    expect(invocationAction(item('tool_f015345679abcdef_generatepage'))).toMatchObject({
      verb: '生成页面',
      family: 'write'
    });
    expect(invocationAction(item('tool_f015345679abcdef_unknown')).verb).toBe('运行');
    expect(invocationAction(item('some_plugin_inspect')).verb).toBe('运行');
  });

  it('keeps exact document links and recorded names in a bounded host receipt', () => {
    expect(
      invocationAction(
        item('tool_f015345679abcdef_inspect', {
          output: {
            truncated: true,
            contentDigest: 'sha256:source',
            originalBytes: 490000,
            receipt: { documentId: 'real-id', title: '立项报告', detailsOmitted: true }
          }
        })
      )
    ).toMatchObject({ documentId: 'real-id', artifact: '立项报告', label: '阅读 立项报告' });
  });

  it('enriches a compact Office receipt and reuses a later inspect title', () => {
    expect(
      invocationAction(
        item('office_create', {
          output: { documentId: 'doc-1', format: 'pptx', title: '季度报告', detailsOmitted: true }
        })
      )
    ).toMatchObject({
      family: 'write',
      verb: '创建',
      artifact: '季度报告',
      documentId: 'doc-1'
    });
    const items = [
      item('office_create', {
        id: 'create-1',
        output: { documentId: 'doc-1', format: 'pptx' }
      }),
      item('office_inspect', {
        id: 'inspect-1',
        output: { documentId: 'doc-1', format: 'pptx', result: { title: '班组交接' } }
      })
    ];
    const known = collectKnownArtifacts(items);
    expect(invocationAction(items[0]!, known)).toMatchObject({
      verb: '创建',
      artifact: '班组交接',
      documentId: 'doc-1'
    });
  });

  it('never invents a placeholder file name for an unnamed document', () => {
    expect(
      invocationAction(
        item('office_create', {
          output: { documentId: 'doc-1', format: 'pptx', detailsOmitted: true }
        })
      )
    ).toMatchObject({ verb: '创建', artifact: undefined, documentId: 'doc-1', label: '创建' });
    expect(
      invocationAction(
        item('office_inspect', {
          title: '查看文档',
          output: { documentId: 'doc-1', format: 'docx', detailsOmitted: true }
        })
      ).artifact
    ).toBeUndefined();
  });

  it('prefers a recorded file name, then the whole-document title, for one document', () => {
    const items = [
      item('office_inspect', {
        id: 'inspect-slide',
        output: {
          documentId: 'doc-1',
          format: 'pptx',
          title: '• 检索精度与召回率权衡',
          resultSummary: { slidesCount: 1 }
        }
      }),
      item('office_inspect', {
        id: 'inspect-deck',
        output: {
          documentId: 'doc-1',
          format: 'pptx',
          title: 'Agent Memory',
          resultSummary: { slidesCount: 6 }
        }
      })
    ];
    expect(collectKnownArtifacts(items).get('doc-1')).toBe('Agent Memory');
    expect(invocationAction(items[0]!, collectKnownArtifacts(items)).artifact).toBe('Agent Memory');
    expect(
      collectKnownArtifacts([
        ...items,
        item('office_export', {
          id: 'export-1',
          output: { documentId: 'doc-1', fileName: '季度复盘.pptx' }
        })
      ]).get('doc-1')
    ).toBe('季度复盘.pptx');
  });

  it('does not treat product chrome or progress copy as the call object', () => {
    expect(
      invocationAction(
        item('search_web', {
          subject: '模型原生搜索',
          title: '正在检索公开网络',
          output: { sources: [{ title: '搜索结果', url: 'https://example.com/time' }] }
        })
      )
    ).toMatchObject({ family: 'search', verb: '正在检索公开网络', artifact: '搜索结果' });
    expect(invocationAction(item('office_create')).artifact).toBeUndefined();
  });

  it('names a failed call by its typed reason code, never by tool prose', () => {
    const failed = (output: PlatformJsonValue) =>
      invocationAction({ ...item('office_inspect', { output }), status: 'failed' });
    expect(failed({ error: 'invalid_arguments', guidance: 'Inspect the latest…' })).toMatchObject({
      outcome: '参数无效',
      label: '阅读'
    });
    expect(failed({ error: 'version_conflict' }).outcome).toBe('版本冲突');
    expect(
      failed({ failureCode: 'not_found', error: 'private provider diagnostics' }).outcome
    ).toBe('未找到目标内容');
    expect(failed({ failureCode: 'plugin_tool_failed' }).outcome).toBe('插件返回了执行错误');
    expect(failed({ failureCode: 'unknown_provider_code' }).outcome).toBe('未成功');
    expect(failed({ error: '连接超时' }).outcome).toBe('未成功');
    expect(failed({ error: 'some_new_code' }).outcome).toBe('未成功');
    expect(invocationAction({ ...item('office_inspect'), status: 'cancelled' }).outcome).toBe(
      '已取消'
    );
    expect(invocationAction(item('office_inspect')).outcome).toBeUndefined();
  });
});

describe('invocationPluginName', () => {
  it('recognises the plugin a call went through and ignores caller chrome', () => {
    expect(invocationPluginName(item('office_inspect'))).toBe('KeeCo-Office');
    expect(invocationPluginName(item('office_inspect', { subject: 'KeeCo Office' }))).toBe(
      'KeeCo-Office'
    );
    expect(invocationPluginName(item('search', { kind: 'plugin', subject: 'github' }))).toBe(
      'github'
    );
    expect(invocationPluginName(item('office_inspect', { subject: '主持人' }))).toBeUndefined();
    expect(invocationPluginName(item('search_web', { subject: '模型原生搜索' }))).toBeUndefined();
    expect(
      invocationPluginName(item('office_inspect', { subject: 'keeco.office.office' }))
    ).toBeUndefined();
    expect(
      invocationPluginName(item('load', { kind: 'skill', subject: 'brainstorming' }))
    ).toBeUndefined();
  });
});

describe('buildCollaborationProcessStream', () => {
  it('folds consecutive calls through one plugin into a span and reopens it after reasoning', () => {
    const entries = buildCollaborationProcessStream(
      [
        {
          sequence: 2,
          kind: 'reasoning',
          turn: 1,
          text: '再看提案。',
          createdAt: '2026-08-20T06:00:03Z'
        }
      ],
      [
        item('office_inspect', { id: 'inspect-1', startedAt: '2026-08-20T06:00:01Z' }),
        item('office_propose', { id: 'propose-1', startedAt: '2026-08-20T06:00:02Z' }),
        item('search_web', {
          id: 'native-1',
          subject: '模型原生搜索',
          startedAt: '2026-08-20T06:00:04Z'
        }),
        item('office_listproposals', { id: 'list-1', startedAt: '2026-08-20T06:00:05Z' })
      ]
    );
    expect(entries.map((entry) => entry.kind)).toEqual(['plugin', 'reasoning', 'call', 'plugin']);
    expect(entries[0]).toMatchObject({
      kind: 'plugin',
      name: 'KeeCo-Office',
      calls: [{ id: 'inspect-1' }, { id: 'propose-1' }]
    });
    expect(entries[3]).toMatchObject({ kind: 'plugin', calls: [{ id: 'list-1' }] });
  });

  it('keeps reasoning and tool calls in one chronological stream', () => {
    const entries = buildCollaborationProcessStream(
      [
        {
          sequence: 1,
          kind: 'reasoning',
          turn: 1,
          text: '先看文档。',
          createdAt: '2026-08-20T06:00:00Z'
        },
        {
          sequence: 3,
          kind: 'reasoning',
          turn: 1,
          text: '再改标题。',
          createdAt: '2026-08-20T06:00:03Z'
        }
      ],
      [
        item('office_inspect', {
          id: 'inspect-1',
          subject: '主持人',
          startedAt: '2026-08-20T06:00:01Z',
          output: { documentId: 'doc-1', format: 'pptx', result: { title: '季度报告' } }
        })
      ]
    );
    expect(entries.map((entry) => entry.kind)).toEqual(['reasoning', 'call', 'reasoning']);
    expect(entries[0]).toMatchObject({ kind: 'reasoning', text: '先看文档。' });
    expect(entries[2]).toMatchObject({ kind: 'reasoning', text: '再改标题。' });
  });
});

it('uses plugin-authored action titles before legacy operation mappings', () => {
  for (const title of ['核对数据质量', '整理会议记录', '筛选相关资料']) {
    expect(invocationAction(item('search', { title })).verb).toBe(title);
  }
});
