import { describe, expect, it } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import {
  collaborationPrimaryItems,
  compareCollaborationTimestamps,
  mergeCollaborationPrimaryItems
} from './collaborationPrimaryProjection';

function run(): CollaborationRunView {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    status: 'succeeded',
    strategy: 'supervisor',
    presentation: {
      lifecycle: 'terminal',
      stage: 3,
      label: '已完成',
      detail: '',
      activity: '',
      tone: 'success',
      allowedActions: []
    },
    goal: { id: 'goal', title: '整理发布说明', outcome: '', successCriteria: [] },
    steps: [],
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-09-08T00:00:00Z',
    updatedAt: '2026-09-08T00:00:05Z'
  };
}

const approvalRequest = (interactionId: string) => ({
  type: 'approval_request' as const,
  status: 'pending' as const,
  interactionId,
  title: '允许「产品发布说明」更新到 v4？',
  description: '变更：发布日期 10/16 → 10/18',
  risk: '此操作可能修改受控数据。',
  scope: 'operation' as const,
  details: [{ label: '操作类型', value: '文档' }],
  expectedVersion: 2,
  approve: { label: '允许', decisionKey: 'k-approve', decisionDigest: 'sha256:' + 'a'.repeat(64) },
  reject: { label: '拒绝', decisionKey: 'k-reject', decisionDigest: 'sha256:' + 'b'.repeat(64) }
});

const inputRequest = (interactionId: string, stepId: string) => ({
  type: 'input_request' as const,
  status: 'pending' as const,
  interactionId,
  stepId,
  agentName: '发布助手',
  prompt: '这次发布说明面向哪些用户？',
  options: ['全部用户', '试点客户', '内部团队'],
  expectedVersion: 1,
  deadline: '2026-09-08T01:00:00Z'
});

describe('collaborationPrimaryItems', () => {
  it('keeps the original question time across later run updates and cold reloads', () => {
    const value = run();
    value.status = 'waiting_input';
    value.presentation = { ...value.presentation, lifecycle: 'waiting', tone: 'waiting' };
    value.inputRequests = [
      { ...inputRequest('q-pending', 'host'), requestedAt: '2026-09-08T00:00:01Z' }
    ];
    const first = collaborationPrimaryItems(value);
    const reloaded = collaborationPrimaryItems({
      ...value,
      updatedAt: '2026-09-08T00:30:00Z'
    });
    const question = (items: typeof first) => items.find((item) => item.id === 'q-pending');
    expect(question(first)).toMatchObject({ createdAt: '2026-09-08T00:00:01Z' });
    expect(question(reloaded)).toEqual(question(first));
  });

  it('projects only spec-allowed kinds for a run mixing process, replies and interactions', () => {
    const value = run();
    value.status = 'waiting_approval';
    value.presentation = { ...value.presentation, lifecycle: 'waiting', tone: 'waiting' };
    value.planningOutputDeltas = [
      {
        sequence: 1,
        kind: 'reasoning',
        turn: 1,
        text: '主持人的内部推理',
        createdAt: '2026-09-08T00:00:01Z'
      },
      {
        sequence: 2,
        kind: 'answer',
        turn: 1,
        text: '{"delegate":"search"}',
        createdAt: '2026-09-08T00:00:02Z'
      },
      {
        sequence: 3,
        kind: 'message',
        turn: 1,
        text: '我先确认发布范围。',
        createdAt: '2026-09-08T00:00:03Z'
      }
    ];
    value.steps = [
      {
        id: 'search',
        role: 'delegate',
        status: 'succeeded',
        agentName: '检索助手',
        attempt: 1,
        dependsOn: [],
        output: { answer: '检索结论' },
        agentLoop: {
          status: 'succeeded',
          turns: [
            {
              number: 1,
              steps: [
                {
                  kind: 'plugin',
                  status: 'succeeded',
                  operation: 'bocha_web_search',
                  startedAt: '2026-09-08T00:00:03.5Z',
                  completedAt: '2026-09-08T00:00:04Z',
                  output: { title: '原始搜索结果' }
                }
              ]
            }
          ]
        }
      }
    ];
    value.result = { answer: '检索结论' };
    value.userInputs = [
      {
        id: 'input-1',
        content: '请继续。',
        source: 'composer',
        createdAt: '2026-09-08T00:00:02.5Z'
      },
      {
        id: 'host-input-answer:q-form',
        content: '试点客户',
        source: 'form',
        createdAt: '2026-09-08T00:00:01.5Z'
      }
    ];
    value.inputRequests = [inputRequest('q-pending', 'search')];
    value.inputResults = [
      {
        interactionId: 'q-form',
        prompt: '面向哪些用户？',
        answer: '试点客户',
        requestedAt: '2026-09-08T00:00:01Z',
        completedAt: '2026-09-08T00:00:01.5Z'
      }
    ];
    value.approvalRequest = approvalRequest('approval-1');

    const items = collaborationPrimaryItems(value);
    const kinds = items.map((item) => item.kind);
    expect(new Set(kinds)).toEqual(new Set(['user', 'published_reply', 'interaction']));

    const serialized = JSON.stringify(items);
    expect(serialized).not.toContain('内部推理');
    expect(serialized).not.toContain('delegate');
    expect(serialized).not.toContain('bocha_web_search');
    expect(serialized).not.toContain('原始搜索结果');

    const replies = items.filter((item) => item.kind === 'published_reply');
    expect(replies).toHaveLength(2);
    expect(replies.find((item) => item.id === 'reply:search')).toMatchObject({
      stepId: 'search',
      agentName: '检索助手',
      content: '检索结论',
      result: true
    });
    expect(replies.find((item) => item.id === 'reply:host')).toMatchObject({
      content: '我先确认发布范围。',
      result: false
    });

    const interactions = items.filter((item) => item.kind === 'interaction');
    expect(interactions.map((item) => item.id).sort()).toEqual([
      'approval-1',
      'q-form',
      'q-pending'
    ]);
    expect(interactions.find((item) => item.id === 'q-pending')).toMatchObject({
      state: 'pending',
      interactionKind: 'input'
    });
    expect(interactions.find((item) => item.id === 'q-form')).toMatchObject({
      state: 'submitted'
    });
    expect(interactions.find((item) => item.id === 'approval-1')).toMatchObject({
      state: 'pending',
      interactionKind: 'approval'
    });

    // A terminal cold snapshot may retain the exact same old request fields.
    value.status = 'cancelled';
    value.presentation = { ...value.presentation, lifecycle: 'terminal' };
    expect(collaborationPrimaryItems(value).filter((item) => item.kind === 'interaction')).toEqual([
      expect.objectContaining({ id: 'q-form', state: 'submitted' })
    ]);
  });

  it('merges streaming prose into the settled reply under one stable identity', () => {
    const streaming = run();
    streaming.status = 'running';
    streaming.presentation = { ...streaming.presentation, lifecycle: 'active' };
    streaming.result = undefined;
    streaming.planningOutputDeltas = [
      {
        sequence: 1,
        kind: 'message',
        turn: 1,
        text: '正在整理发布说明的',
        createdAt: '2026-09-08T00:00:02Z'
      }
    ];
    const streamedItems = collaborationPrimaryItems(streaming);
    expect(streamedItems.filter((item) => item.kind === 'published_reply')).toHaveLength(1);
    const streamedReply = streamedItems.find((item) => item.kind === 'published_reply')!;
    expect(streamedReply).toMatchObject({
      id: 'reply:host',
      content: '正在整理发布说明的',
      result: false
    });

    const settled = run();
    settled.planningOutputDeltas = [
      ...streaming.planningOutputDeltas!,
      {
        sequence: 2,
        kind: 'message',
        turn: 1,
        text: '结论。',
        createdAt: '2026-09-08T00:00:03Z'
      }
    ];
    settled.result = { answer: '正在整理发布说明的结论。' };
    const settledItems = collaborationPrimaryItems(settled);
    const replies = settledItems.filter((item) => item.kind === 'published_reply');
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      id: 'reply:host',
      content: '正在整理发布说明的结论。',
      result: true
    });

    const merged = mergeCollaborationPrimaryItems(streamedItems, settledItems);
    expect(merged.filter((item) => item.kind === 'published_reply')).toHaveLength(1);
    expect(merged.find((item) => item.id === 'reply:host')).toMatchObject({
      content: '正在整理发布说明的结论。',
      result: true
    });
  });

  it('keeps a settled short correction across out-of-order streaming snapshots', () => {
    const streaming = run();
    streaming.status = 'running';
    streaming.presentation = { ...streaming.presentation, lifecycle: 'active' };
    streaming.result = undefined;
    streaming.planningOutputDeltas = [
      {
        sequence: 1,
        kind: 'message',
        turn: 1,
        text: '这是较长的旧流式回答，其中包含后来被更正的日期、数量和执行安排。',
        createdAt: '2026-09-08T00:00:02Z'
      }
    ];
    const settled = run();
    settled.updatedAt = '2026-09-08T00:00:06Z';
    settled.result = { answer: '最终更正：日期待确认。' };

    const streamedItems = collaborationPrimaryItems(streaming);
    const settledItems = collaborationPrimaryItems(settled);
    for (const merged of [
      mergeCollaborationPrimaryItems(streamedItems, settledItems),
      mergeCollaborationPrimaryItems(settledItems, streamedItems)
    ]) {
      expect(merged.find((item) => item.id === 'reply:host')).toMatchObject({
        content: '最终更正：日期待确认。',
        result: true
      });
    }

    const sharedPrefix = {
      sequence: 1,
      kind: 'message' as const,
      turn: 1,
      text: '安排：',
      createdAt: '2026-09-08T00:00:02Z'
    };
    const earlierSettlement = run();
    earlierSettlement.updatedAt = '2026-09-08T00:00:04Z';
    earlierSettlement.planningOutputDeltas = [sharedPrefix];
    earlierSettlement.result = { answer: '安排：9月28日上线，原安排细节' };
    const laterSettlement = run();
    laterSettlement.updatedAt = '2026-09-08T00:00:06Z';
    laterSettlement.planningOutputDeltas = [sharedPrefix];
    laterSettlement.result = { answer: '安排：日期待确认' };
    const earlierItems = collaborationPrimaryItems(earlierSettlement);
    const laterItems = collaborationPrimaryItems(laterSettlement);
    expect(earlierItems.find((item) => item.id === 'reply:host')).toMatchObject({
      createdAt: '2026-09-08T00:00:02Z',
      settledAt: '2026-09-08T00:00:04Z'
    });
    expect(laterItems.find((item) => item.id === 'reply:host')).toMatchObject({
      createdAt: '2026-09-08T00:00:02Z',
      settledAt: '2026-09-08T00:00:06Z'
    });
    for (const merged of [
      mergeCollaborationPrimaryItems(earlierItems, laterItems),
      mergeCollaborationPrimaryItems(laterItems, earlierItems)
    ]) {
      expect(merged.find((item) => item.id === 'reply:host')).toMatchObject({
        content: '安排：日期待确认',
        result: true
      });
    }
  });

  it('attributes a verbatim host result to the delegate author without duplicating it', () => {
    const value = run();
    value.steps = [
      {
        id: 'draft',
        role: 'delegate',
        status: 'succeeded',
        agentName: '写作助手',
        attempt: 1,
        dependsOn: [],
        output: { answer: '发布说明 v4 已准备好。' },
        agentLoop: {
          status: 'succeeded',
          turns: [
            {
              number: 1,
              steps: [
                {
                  kind: 'tool',
                  status: 'succeeded',
                  operation: 'write_document',
                  completedAt: '2026-09-08T00:00:04Z'
                }
              ]
            }
          ]
        }
      }
    ];
    value.result = { answer: '发布说明 v4 已准备好。' };
    const replies = collaborationPrimaryItems(value).filter(
      (item) => item.kind === 'published_reply'
    );
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      id: 'reply:draft',
      stepId: 'draft',
      agentName: '写作助手',
      result: true
    });
  });

  it('keeps a failed agent streaming its own published answer without a platform notice reply', () => {
    const value = run();
    value.status = 'failed';
    value.presentation = { ...value.presentation, label: '失败', tone: 'danger' };
    value.result = {
      answer:
        '任务尚未完成：本轮执行已达到安全上限，已保留当前结果和进度。请继续协作或缩小剩余任务范围。'
    };
    value.steps = [
      {
        id: 'search',
        role: 'delegate',
        status: 'failed',
        agentName: '检索助手',
        attempt: 1,
        dependsOn: [],
        outputDeltas: [
          {
            sequence: 1,
            kind: 'answer',
            turn: 1,
            text: '已经找到两份来源，第三份无法访问。',
            createdAt: '2026-09-08T00:00:04Z'
          }
        ]
      }
    ];
    const replies = collaborationPrimaryItems(value).filter(
      (item) => item.kind === 'published_reply'
    );
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      id: 'reply:search',
      stepId: 'search',
      agentName: '检索助手',
      content: '已经找到两份来源，第三份无法访问。'
    });
  });

  it('is stable when the same facts are replayed or duplicated in one snapshot', () => {
    const value = run();
    value.planningOutputDeltas = [
      { sequence: 1, kind: 'message', turn: 1, text: '第一段', createdAt: '2026-09-08T00:00:01Z' },
      // A reconnect replays the same sequence before the cursor advances.
      { sequence: 1, kind: 'message', turn: 1, text: '第一段', createdAt: '2026-09-08T00:00:01Z' }
    ];
    value.result = { answer: '第一段' };
    const replies = collaborationPrimaryItems(value).filter(
      (item) => item.kind === 'published_reply'
    );
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ id: 'reply:host', content: '第一段' });

    const once = collaborationPrimaryItems(value);
    const merged = mergeCollaborationPrimaryItems(once, collaborationPrimaryItems(value));
    expect(merged).toHaveLength(once.length);
  });

  it('lets a completed receipt outrank a stale pending projection of the same interaction', () => {
    const value = run();
    value.inputRequests = [inputRequest('q-answered', 'search')];
    value.inputResults = [
      {
        interactionId: 'q-answered',
        prompt: '这次发布说明面向哪些用户？',
        answer: '全部用户',
        requestedAt: '2026-09-08T00:00:01Z',
        completedAt: '2026-09-08T00:00:02Z'
      }
    ];
    value.userInputs = [
      {
        id: 'host-input-answer:q-answered',
        content: '全部用户',
        source: 'form',
        createdAt: '2026-09-08T00:00:02Z'
      }
    ];
    const interactions = collaborationPrimaryItems(value).filter(
      (item) => item.kind === 'interaction'
    );
    expect(interactions).toHaveLength(1);
    expect(interactions[0]).toMatchObject({
      id: 'q-answered',
      state: 'submitted',
      interactionKind: 'input'
    });

    // An older snapshot still projecting the pending wait must not resurrect it.
    const stale = run();
    stale.inputRequests = [inputRequest('q-answered', 'search')];
    const staleItems = collaborationPrimaryItems(stale);
    const merged = mergeCollaborationPrimaryItems(interactions, staleItems);
    const mergedInteraction = merged.filter((item) => item.kind === 'interaction');
    expect(mergedInteraction).toHaveLength(1);
    expect(mergedInteraction[0]).toMatchObject({ id: 'q-answered', state: 'submitted' });
  });

  it('orders interleaved publications by sub-millisecond-aware time, then stable id', () => {
    const value = run();
    value.planningOutputDeltas = [
      {
        sequence: 1,
        kind: 'message',
        turn: 1,
        text: '先回答一半',
        createdAt: '2026-09-08T00:00:02.100Z'
      }
    ];
    value.userInputs = [
      {
        // Same millisecond, later nanoseconds: must land after the prose.
        id: 'input-late',
        content: '补充一下',
        source: 'composer',
        createdAt: '2026-09-08T00:00:02.100400Z'
      },
      {
        id: 'input-early',
        content: '最初的问题',
        source: 'composer',
        createdAt: '2026-09-08T00:00:01Z'
      }
    ];
    value.result = { answer: '先回答一半' };
    expect(
      compareCollaborationTimestamps('2026-09-08T00:00:02.100400Z', '2026-09-08T00:00:02.100Z')
    ).toBeGreaterThan(0);
    const ids = collaborationPrimaryItems(value).map((item) => item.id);
    expect(ids).toEqual(['input-early', 'reply:host', 'input-late']);
  });

  it('keeps every published reply present in the searchable and copyable projection', async () => {
    const { collaborationAssistantReferences, collaborationAssistantSearchItems } =
      await import('./CollaborationRunMessages');
    const value = run();
    value.steps = [
      {
        id: 'draft',
        role: 'delegate',
        status: 'succeeded',
        agentName: '写作助手',
        attempt: 1,
        dependsOn: [],
        output: { answer: '发布说明 v4 已准备好。' }
      },
      {
        id: 'review',
        role: 'review',
        status: 'succeeded',
        agentName: '核验助手',
        attempt: 1,
        dependsOn: ['draft'],
        output: { answer: '核验通过。' }
      }
    ];
    value.status = 'partial';
    value.result = { outcome: 'blocked', completeness: 'degraded', attachments: [] };
    const replies = collaborationPrimaryItems(value).filter(
      (item) => item.kind === 'published_reply'
    );
    expect(replies).toHaveLength(2);
    const searchable = collaborationAssistantSearchItems(value).map((item) => item.content);
    const reference = collaborationAssistantReferences(value)[0]!;
    for (const reply of replies) {
      expect(searchable.some((content) => content.includes(reply.content))).toBe(true);
      expect(reference.content).toContain(reply.content);
    }
  });
});
