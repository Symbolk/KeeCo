import { describe, expect, it } from 'vitest';
import type { CollaborationRunView, CollaborationRunOutputDeltaView } from '@tlaic/shared/api';
import { collaborationMessageTimeline } from './collaborationMessageTimeline';
import { buildCollaborationProcessStream } from './collaborationInvocationGroups';

const at = (second: number) => `2026-09-13T00:00:${String(second).padStart(2, '0')}Z`;
const delta = (text: string, sequence: number): CollaborationRunOutputDeltaView => ({
  kind: 'message',
  turn: 1,
  sequence,
  text,
  createdAt: at(sequence)
});
function run(): CollaborationRunView {
  return {
    collaborationId: 'c',
    runId: 'r',
    status: 'running',
    strategy: 'supervisor',
    presentation: {
      lifecycle: 'active',
      stage: 2,
      label: '执行中',
      detail: '',
      activity: '',
      tone: 'running',
      allowedActions: ['cancel']
    },
    goal: { id: 'g', title: '并行核验', outcome: '', successCriteria: [] },
    steps: ['a', 'b'].map((id) => ({
      id,
      role: 'delegate',
      status: 'running',
      agentName: id,
      attempt: 1,
      dependsOn: []
    })),
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: at(0),
    updatedAt: at(9)
  };
}
const text = (value: CollaborationRunView) =>
  collaborationMessageTimeline(value).map((item) =>
    item.kind === 'assistant'
      ? item.deltas.map((delta) => delta.text).join('')
      : item.kind === 'user'
        ? item.input.content
        : 'interaction'
  );

describe('parallel inline message timeline', () => {
  it('keeps interleaved chunks in independent stable author blocks', () => {
    const value = run();
    value.steps[0]!.outputDeltas = [delta('A1', 1)];
    value.steps[1]!.outputDeltas = [delta('B1', 2)];
    const ids = collaborationMessageTimeline(value).map((item) => item.id);
    value.steps[0]!.outputDeltas.push(delta('A2', 3));
    value.steps[1]!.outputDeltas.push(delta('B2', 4));
    expect(text(value)).toEqual(['A1A2', 'B1B2']);
    expect(collaborationMessageTimeline(value).map((item) => item.id)).toEqual(ids);
    value.steps.reverse();
    expect(text(value)).toEqual(['A1A2', 'B1B2']);
  });

  it('starts new blocks after user input without moving prior author text', () => {
    const value = run();
    value.steps[0]!.outputDeltas = [delta('A1', 1), delta('A2', 4)];
    value.steps[1]!.outputDeltas = [delta('B1', 2), delta('B2', 5)];
    value.userInputs = [{ id: 'u', source: 'composer', content: '补充', createdAt: at(3) }];
    expect(text(value)).toEqual(['A1', 'B1', '补充', 'A2', 'B2']);
  });

  it('deduplicates replayed deltas while preserving separate turns', () => {
    const value = run();
    const first = delta('第一轮', 1);
    value.steps[0]!.outputDeltas = [first, first, { ...delta('第二轮', 2), turn: 2 }];
    expect(text(value)).toEqual(['第一轮', '第二轮']);
  });

  it('places tool-only activity in its author block before the final answer', () => {
    const value = run();
    value.steps[0]!.agentLoop = {
      status: 'running',
      turns: [
        {
          number: 1,
          steps: [
            {
              activityId: 'call',
              kind: 'tool',
              status: 'running',
              operation: 'search',
              startedAt: at(1)
            }
          ]
        }
      ]
    };
    const before = collaborationMessageTimeline(value);
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ stepId: 'a', invocations: [{ id: expect.any(String) }] });
    value.steps[0]!.outputDeltas = [delta('已找到', 2)];
    const after = collaborationMessageTimeline(value);
    expect(after).toHaveLength(1);
    expect(after[0]!.id).toBe(before[0]!.id);
    expect(text(value)).toEqual(['已找到']);
  });

  it('keeps reasoning, the tool call and prose in one chronological model turn', () => {
    const value = run();
    value.steps = [value.steps[0]!];
    value.steps[0]!.outputDeltas = [
      { ...delta('先检查文档', 1), kind: 'reasoning' },
      { ...delta('现在开始写入', 3), kind: 'answer' }
    ];
    value.steps[0]!.agentLoop = {
      status: 'running',
      turns: [
        {
          number: 1,
          steps: [
            {
              activityId: 'office-call',
              kind: 'tool',
              status: 'succeeded',
              operation: 'create',
              startedAt: at(2),
              completedAt: at(2)
            }
          ]
        }
      ]
    };
    const messages = collaborationMessageTimeline(value);
    expect(messages).toHaveLength(1);
    const message = messages[0];
    expect(message).toMatchObject({ kind: 'assistant', stepId: 'a' });
    if (message?.kind !== 'assistant') throw new Error('Expected assistant message');
    expect(buildCollaborationProcessStream(message.deltas, message.invocations)).toMatchObject([
      { kind: 'reasoning', text: '先检查文档' },
      { kind: 'call', item: { id: 'office-call' } },
      { kind: 'message', text: '现在开始写入' }
    ]);
  });

  it('does not repeat a streamed step when the settled answer is the same text', () => {
    const value = run();
    value.status = 'succeeded';
    value.steps = [{ ...value.steps[0]!, status: 'succeeded' }];
    value.steps[0]!.outputDeltas = [{ ...delta('已经整理好', 1), kind: 'answer' }];
    value.result = { answer: '已经整理好' };
    const messages = collaborationMessageTimeline(value).filter(
      (item) => item.kind === 'assistant'
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ stepId: 'a' });
    expect(text(value)).toEqual(['已经整理好']);
  });

  it('publishes a multi-turn tool result only once when the host accepts its final turn', () => {
    const value = run();
    value.status = 'succeeded';
    value.steps = [{ ...value.steps[0]!, status: 'succeeded' }];
    value.steps[0]!.outputDeltas = [
      { ...delta('先检查能力。', 1), kind: 'answer' },
      { ...delta('DOCX 可用。', 3), kind: 'answer', turn: 2 }
    ];
    value.steps[0]!.agentLoop = {
      status: 'succeeded',
      turns: [
        {
          number: 1,
          steps: [
            {
              activityId: 'office-capabilities',
              kind: 'tool',
              status: 'succeeded',
              operation: 'capabilities',
              startedAt: at(2)
            }
          ]
        }
      ]
    };
    value.result = { answer: 'DOCX 可用。' };
    const messages = collaborationMessageTimeline(value).filter(
      (item) => item.kind === 'assistant'
    );
    expect(messages).toHaveLength(2);
    expect(messages.every((item) => item.stepId === 'a')).toBe(true);
    expect(messages.filter((item) => item.result)).toHaveLength(1);
    expect(text(value)).toEqual(['先检查能力。', 'DOCX 可用。']);
  });

  it('does not publish host routing JSON or empty provider markers', () => {
    const value = run();
    value.planningOutputDeltas = [
      { ...delta('{"selectedGrantIds":["private"]}', 1), kind: 'answer' },
      { ...delta('</think>', 2), kind: 'reasoning' }
    ];
    expect(collaborationMessageTimeline(value)).toEqual([]);
  });
});
