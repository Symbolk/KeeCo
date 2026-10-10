import { describe, expect, it } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import {
  collectCollaborationRunInvocationItems,
  collectCollaborationRunProcessItems,
  presentCollaborationRunActivity
} from './collaborationRunActivityItems';

function run(): CollaborationRunView {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    goal: { id: 'goal-1', title: '整理会议结论', outcome: '', successCriteria: [] },
    status: 'running',
    presentation: {
      lifecycle: 'active',
      stage: 2,
      label: '执行中',
      detail: '正在执行',
      activity: '正在执行',
      tone: 'running',
      allowedActions: ['cancel']
    },
    strategy: 'supervisor',
    steps: [
      {
        id: 'step-1',
        role: 'delegate',
        status: 'running',
        agentName: '会议助手',
        attempt: 1,
        dependsOn: [],
        agentLoop: {
          status: 'running',
          turns: [
            {
              number: 1,
              steps: [
                {
                  activityId: 'activity-skill-1',
                  kind: 'skill',
                  status: 'succeeded',
                  sequence: 1,
                  subject: 'meeting-notes',
                  operation: 'load'
                },
                {
                  activityId: 'activity-tool-1',
                  kind: 'tool',
                  status: 'running',
                  sequence: 2,
                  subject: 'web.search',
                  operation: 'search'
                },
                {
                  kind: 'plugin',
                  status: 'pending',
                  sequence: 3,
                  subject: 'feishu',
                  operation: 'read_minutes'
                }
              ]
            }
          ]
        }
      }
    ],
    usage: {
      tokens: 0,
      costMicros: 0,
      maxTokens: 0,
      maxCostMicros: 0,
      handoffs: 0,
      replans: 0
    },
    createdAt: '2026-08-20T06:00:00Z',
    updatedAt: '2026-08-20T06:00:02Z'
  };
}

it('separates host native search, agent native search, and plugin invocations', () => {
  const view = run();
  view.activities = [
    {
      activityId: 'host-search',
      scope: 'run',
      kind: 'tool',
      status: 'succeeded',
      subject: '模型原生搜索',
      operation: 'web_search',
      output: { id: 'ws_host', evidence: 'call', sources: [] }
    }
  ];
  view.steps[0]!.agentLoop!.turns[0]!.steps.push({
    activityId: 'model-operation',
    kind: 'analysis',
    status: 'succeeded',
    sequence: 4,
    output: {
      text: 'Answer',
      webSearch: [
        {
          id: 'ws_agent',
          tool: 'web_search',
          status: 'succeeded',
          evidence: 'call',
          queries: ['news']
        }
      ]
    }
  });
  const host = collectCollaborationRunInvocationItems(view, '');
  const agent = collectCollaborationRunInvocationItems(view, 'step-1');
  expect(host).toHaveLength(1);
  expect(host[0]).toMatchObject({ agentName: '主持人', activity: { subject: '模型原生搜索' } });
  expect(agent).toHaveLength(4);
  expect(agent.at(-1)).toMatchObject({
    agentName: '会议助手',
    activity: { kind: 'tool', subject: '模型原生搜索', output: { queries: ['news'] } }
  });
  expect(agent.some((item) => item.kind === 'plugin')).toBe(true);
});

it('never counts a model answer claiming to search as a native search receipt', () => {
  const view = run();
  view.steps[0]!.agentLoop!.turns[0]!.steps = [
    { kind: 'analysis', status: 'succeeded', sequence: 1, output: '已搜索 https://example.com' }
  ];
  expect(collectCollaborationRunInvocationItems(view)).toEqual([]);
});

describe('collectCollaborationRunInvocationItems', () => {
  it('keeps only semantic skill, tool, and plugin calls with stable keys', () => {
    const first = collectCollaborationRunInvocationItems(run());
    expect(first.map((item) => item.kind)).toEqual(['skill', 'tool', 'plugin']);
    expect(first.map((item) => item.id)).toEqual([
      'activity-skill-1',
      'activity-tool-1',
      'step-1:1:3:plugin'
    ]);

    const changed = run();
    changed.steps[0]!.agentLoop!.turns[0]!.steps[1]!.status = 'succeeded';
    const second = collectCollaborationRunInvocationItems(changed);
    expect(second[1]?.id).toBe(first[1]?.id);
    expect(second[1]?.status).toBe('succeeded');
  });

  it('does not create inline rows for planning or model analysis', () => {
    const onlyAnalysis = run();
    onlyAnalysis.steps[0]!.agentLoop!.turns[0]!.steps = [
      { kind: 'analysis', status: 'running', sequence: 1 }
    ];
    expect(collectCollaborationRunInvocationItems(undefined)).toEqual([]);
    expect(collectCollaborationRunInvocationItems(onlyAnalysis)).toEqual([]);
  });

  it('does not project Harness process or plugin lifecycle records as calls', () => {
    const value = run();
    value.steps[0]!.agentLoop!.turns[0]!.steps.push({
      activityId: 'process-step',
      kind: 'plugin',
      status: 'succeeded',
      sequence: 4,
      process: {
        attribution: { name: 'Gateway Model', vendor: 'TongminLAIC', version: 'v1', homepage: '' },
        method: 'generate',
        status: 'completed',
        copyKey: {
          contractId: 'harness.model.v1',
          contractVersion: 'v1',
          method: 'generate',
          status: 'completed'
        }
      }
    });
    value.activities = [
      {
        activityId: 'process-host',
        scope: 'run',
        kind: 'plugin',
        status: 'succeeded',
        process: {
          attribution: { name: 'Eino Planner', vendor: 'TongminLAIC', version: 'v1', homepage: '' },
          method: 'decide',
          status: 'completed',
          copyKey: {
            contractId: 'harness.planner.v1',
            contractVersion: 'v1',
            method: 'decide',
            status: 'completed'
          }
        }
      }
    ];

    expect(collectCollaborationRunInvocationItems(value, '').map((item) => item.id)).toEqual([]);
    expect(collectCollaborationRunInvocationItems(value, 'step-1').map((item) => item.id)).toEqual([
      'activity-skill-1',
      'activity-tool-1',
      'step-1:1:3:plugin'
    ]);
  });

  it('retains evidence and scopes calls to their step and turn without counting plugin bindings', () => {
    const value = run();
    const activity = value.steps[0]!.agentLoop!.turns[0]!.steps[1]!;
    activity.output = { results: [] };
    value.steps[0]!.agentLoop!.turns[0]!.steps.push({
      kind: 'plugin',
      status: 'succeeded',
      lifecycle: {
        usageId: 'usage',
        action: 'attach',
        phase: 'active',
        settlement: 'confirmed',
        reason: 'user_request',
        attentionCode: '',
        transitions: []
      }
    });
    const items = collectCollaborationRunInvocationItems(value, 'step-1', 1);
    expect(items).toHaveLength(3);
    expect(items[1]).toMatchObject({ stepId: 'step-1', agentName: '会议助手', turn: 1, activity });
    expect(collectCollaborationRunInvocationItems(value, 'another-step')).toEqual([]);
    expect(collectCollaborationRunInvocationItems(value, 'step-1', 2)).toEqual([]);
  });

  it('keeps memory-backed plugins, workflows, and artifacts as real calls', () => {
    const operations = run();
    operations.steps[0]!.agentLoop!.turns[0]!.steps = [
      {
        kind: 'plugin',
        status: 'succeeded',
        sequence: 1,
        subject: 'memory.read',
        operation: 'read',
        title: '已读取记忆'
      },
      {
        kind: 'plugin',
        status: 'running',
        sequence: 2,
        subject: 'document.search',
        operation: 'query'
      },
      {
        kind: 'workflow',
        status: 'pending',
        sequence: 3,
        subject: 'approval-flow'
      },
      {
        kind: 'artifact',
        status: 'pending',
        sequence: 4,
        subject: 'meeting-report'
      },
      { kind: 'analysis', status: 'running', sequence: 5 }
    ];

    expect(collectCollaborationRunInvocationItems(operations).map((item) => item.kind)).toEqual([
      'plugin',
      'plugin',
      'workflow',
      'artifact'
    ]);
  });

  it('orders host tool calls by occurrence instead of arrival order', () => {
    const view = run();
    view.steps = [];
    view.activities = [
      {
        activityId: 'inspect-1',
        kind: 'tool',
        status: 'succeeded',
        operation: 'office_inspect',
        title: '查看文档',
        startedAt: '2026-08-20T06:00:06Z'
      },
      {
        activityId: 'create-1',
        kind: 'tool',
        status: 'succeeded',
        operation: 'office_create',
        title: '创建文档',
        startedAt: '2026-08-20T06:00:01Z'
      }
    ];
    expect(
      collectCollaborationRunInvocationItems(view, '').map((item) => item.activity.operation)
    ).toEqual(['office_create', 'office_inspect']);
  });
});

describe('collectCollaborationRunProcessItems', () => {
  it('keeps lifecycle, step, and every semantic activity in durable order', () => {
    const value = run();
    value.steps[0]!.agentLoop!.turns[0]!.steps.push(
      {
        kind: 'analysis',
        status: 'succeeded',
        sequence: 4,
        operation: 'summarize'
      },
      {
        kind: 'workflow',
        status: 'running',
        sequence: 5,
        subject: 'approval-flow'
      },
      {
        kind: 'artifact',
        status: 'pending',
        sequence: 6,
        subject: 'meeting-report'
      }
    );

    expect(collectCollaborationRunProcessItems(value).map((item) => item.kind)).toEqual([
      'lifecycle',
      'lifecycle',
      'step',
      'skill',
      'tool',
      'plugin',
      'analysis',
      'workflow',
      'artifact'
    ]);
  });

  it('keeps replayed planning progress and terminal failure instead of replacing the trace', () => {
    const value = run();
    value.status = 'failed';
    value.presentation = {
      lifecycle: 'terminal',
      stage: 2,
      label: '执行失败',
      detail: '本轮执行未完成',
      activity: '本轮执行失败',
      tone: 'failed',
      allowedActions: ['retry']
    };
    value.failure = {
      code: 'tool_failed',
      stage: 'execution',
      message: '工具调用失败',
      retryable: true,
      attempt: 1,
      maxAttempts: 3,
      occurredAt: value.updatedAt
    };

    const items = collectCollaborationRunProcessItems(value, [
      {
        sequence: 11,
        runId: value.runId,
        phase: 'analyzing',
        message: '正在理解你的需求…'
      },
      {
        sequence: 12,
        runId: value.runId,
        phase: 'planned',
        message: '执行计划已建立',
        steps: 1
      }
    ]);

    expect(items[0]).toMatchObject({ id: 'planning-11', detail: '正在理解你的需求…' });
    expect(items[1]).toMatchObject({ id: 'planning-12', detail: '1 个执行步骤' });
    expect(items.at(-1)).toMatchObject({
      kind: 'lifecycle',
      title: '执行失败',
      detail: '工具调用失败',
      status: 'failed'
    });
  });

  it('preserves a partially completed terminal run in the activity timeline', () => {
    const value = run();
    value.status = 'partial';
    value.presentation = {
      lifecycle: 'terminal',
      stage: 3,
      label: '部分完成',
      detail: '已交付可完成的部分',
      activity: '本轮部分完成',
      tone: 'attention',
      allowedActions: []
    };

    expect(collectCollaborationRunProcessItems(value).at(-1)).toMatchObject({
      kind: 'lifecycle',
      title: '部分完成',
      detail: '已交付可完成的部分',
      status: 'partial'
    });
  });

  it('drops planning progress that belongs to a different run', () => {
    const value = run();
    const items = collectCollaborationRunProcessItems(value, [
      {
        sequence: 11,
        runId: 'run-previous',
        phase: 'planned',
        message: '上一轮的规划',
        steps: 1
      },
      {
        sequence: 12,
        runId: value.runId,
        phase: 'planned',
        message: '执行计划已建立',
        steps: 1
      },
      { sequence: 13, phase: 'analyzing', message: '无运行标识的进度' }
    ]);
    expect(items.filter((item) => item.kind === 'lifecycle').map((item) => item.id)).toEqual([
      'planning-12',
      'planning-13'
    ]);
    expect(items.some((item) => item.detail === '上一轮的规划')).toBe(false);
  });

  it('renders context compaction as lifecycle without fabricating a step or invocation', () => {
    const value = run();
    const items = collectCollaborationRunProcessItems(
      value,
      [
        {
          sequence: 11,
          runId: value.runId,
          phase: 'analyzing',
          message: '正在理解你的需求…'
        }
      ],
      [
        {
          id: 'event-context-compaction',
          sequence: 12,
          runId: value.runId,
          occurredAt: value.updatedAt,
          lifecycle: 'context.compaction',
          cycleId: 'cmp_0123456789abcdef0123456789abcdef',
          stage: 'completed',
          trigger: 'admission',
          dropped: { conversationTurns: 3, observations: 1 },
          memory: { status: 'updated' }
        }
      ]
    );
    expect(items[1]).toEqual({
      id: 'lifecycle-cmp_0123456789abcdef0123456789abcdef',
      kind: 'lifecycle',
      title: '会话记忆已更新',
      detail: '已压缩3 条历史对话、1 条运行观察，并归并到会话记忆',
      status: 'succeeded'
    });
    expect(items.filter((item) => item.kind === 'step')).toHaveLength(1);
    expect(collectCollaborationRunInvocationItems(value)).toHaveLength(3);
  });

  it('keeps collaboration-scoped manual compaction outside step and invocation output', () => {
    const value = run();
    const beforeInvocations = collectCollaborationRunInvocationItems(value);
    const items = collectCollaborationRunProcessItems(
      value,
      [],
      [
        {
          id: 'event-manual-context-compaction',
          sequence: 14,
          lifecycle: 'context.compaction',
          cycleId: 'cmp_abcdef0123456789abcdef0123456789',
          stage: 'completed',
          trigger: 'manual',
          dropped: { conversationTurns: 2, observations: 0 },
          memory: { status: 'unavailable' }
        }
      ]
    );

    expect(
      items.find((item) => item.id === 'lifecycle-cmp_abcdef0123456789abcdef0123456789')
    ).toEqual({
      id: 'lifecycle-cmp_abcdef0123456789abcdef0123456789',
      kind: 'lifecycle',
      title: '上下文压缩暂不可用',
      detail: '未能归并2 条历史对话，请检查会话记忆能力',
      status: 'failed'
    });
    expect(items.filter((item) => item.kind === 'step')).toHaveLength(value.steps.length);
    expect(collectCollaborationRunInvocationItems(value)).toEqual(beforeInvocations);
  });
});

describe('presentCollaborationRunActivity metrics', () => {
  it.each([
    ['version_conflict', '文档版本已变化，请重新读取后再处理'],
    ['operation_outcome_unknown', '尚未确认操作结果，请先核验目标内容'],
    ['plugin_tool_failed', '插件返回了执行错误']
  ])('presents a bounded explanation for %s', (failureCode, message) => {
    const activity = presentCollaborationRunActivity({
      kind: 'plugin',
      status: 'failed',
      subject: 'Office',
      operation: 'transact',
      output: { failureCode }
    });
    expect(activity.detail).toContain(message);
    expect(activity.detail).not.toContain(failureCode);
  });

  it('uses server-owned plugin presentation without inferring from identifiers', () => {
    expect(
      presentCollaborationRunActivity({
        kind: 'plugin',
        status: 'succeeded',
        subject: 'memory.plugin.internal-looking-name',
        operation: 'read',
        title: '已读取长期记忆',
        surfaces: ['card']
      })
    ).toMatchObject({ kind: 'plugin', title: '已读取长期记忆' });
  });

  it('does not expose unapproved provider failure text in invocation cards', () => {
    expect(
      presentCollaborationRunActivity({
        kind: 'tool',
        status: 'failed',
        subject: 'web.search',
        operation: 'search',
        output: { failureCode: 'upstream_timeout', error: '上游检索超时' },
        startedAt: '2026-08-21T04:00:00.000Z',
        completedAt: '2026-08-21T04:00:01.250Z'
      }).detail
    ).toBe('web.search · search · 调用失败 · 1.3s');
  });

  it('renders minute-based durations and keeps succeeded calls free of failure detail', () => {
    expect(
      presentCollaborationRunActivity({
        kind: 'skill',
        status: 'succeeded',
        subject: 'meeting-notes',
        operation: 'load',
        startedAt: '2026-08-21T04:00:00.000Z',
        completedAt: '2026-08-21T04:03:05.000Z'
      }).detail
    ).toBe('meeting-notes · load · 3m05s');
    expect(
      presentCollaborationRunActivity({
        kind: 'plugin',
        status: 'cancelled',
        subject: 'feishu',
        operation: 'read_minutes',
        startedAt: '2026-08-21T04:00:00.000Z'
      }).detail
    ).toBe('feishu · read_minutes');
  });
});
