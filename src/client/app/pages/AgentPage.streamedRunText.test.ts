import { describe, expect, it } from 'vitest';
import type { CollaborationRunStepView } from '@tlaic/shared/api';
import { streamedRunText } from './AgentPage';

function step(
  id: string,
  deltas: Array<{
    sequence: number;
    kind: 'reasoning' | 'answer';
    turn: number;
    text: string;
    createdAt: string;
  }>
): CollaborationRunStepView {
  return {
    id,
    role: 'delegate',
    status: 'running',
    agentName: id,
    attempt: 1,
    dependsOn: [],
    outputDeltas: deltas
  };
}

describe('streamedRunText', () => {
  it('never compares provider-local sequences across different steps', () => {
    // Step A (index 3, older activity) vs step B (index 1, newer activity):
    // the step with the most recent delta wins, not the larger index.
    const steps = [
      step('step-a', [
        {
          sequence: 3,
          kind: 'answer',
          turn: 1,
          text: '旧步骤的答案',
          createdAt: '2026-08-21T04:00:01Z'
        }
      ]),
      step('step-b', [
        {
          sequence: 1,
          kind: 'answer',
          turn: 1,
          text: '新步骤的答案',
          createdAt: '2026-08-21T04:00:05Z'
        }
      ])
    ];
    expect(streamedRunText(steps, 'answer')).toBe('新步骤的答案');
  });

  it('keeps prior turns accumulated while a new agent-loop turn starts', () => {
    const steps = [
      step('step-a', [
        { sequence: 1, kind: 'answer', turn: 1, text: '第一轮', createdAt: '2026-08-21T04:00:01Z' },
        { sequence: 2, kind: 'answer', turn: 1, text: '答案', createdAt: '2026-08-21T04:00:02Z' },
        {
          sequence: 1,
          kind: 'reasoning',
          turn: 2,
          text: '第二轮思考',
          createdAt: '2026-08-21T04:00:03Z'
        }
      ])
    ];
    expect(streamedRunText(steps, 'answer')).toBe('第一轮答案');
    expect(streamedRunText(steps, 'reasoning')).toBe('第二轮思考');
  });

  it('orders within a step by turn then sequence and flips back deterministically', () => {
    const earlier = [
      step('step-a', [
        {
          sequence: 1,
          kind: 'answer',
          turn: 1,
          text: 'A',
          createdAt: '2026-08-21T04:00:05Z'
        }
      ]),
      step('step-b', [
        {
          sequence: 1,
          kind: 'answer',
          turn: 1,
          text: 'B',
          createdAt: '2026-08-21T04:00:01Z'
        }
      ])
    ];
    expect(streamedRunText(earlier, 'answer')).toBe('A');
  });
});
