import { describe, expect, it } from 'vitest';
import type { CollaborationRunStepView } from '@keeco/shared/api';
import { buildCollaborationRunExecutionTree } from './collaborationRunExecutionTree';

function step(
  id: string,
  agentName: string,
  role: CollaborationRunStepView['role'],
  dependsOn: string[] = []
): CollaborationRunStepView {
  return {
    id,
    role,
    status: 'pending',
    agentName,
    attempt: 0,
    dependsOn
  };
}

describe('buildCollaborationRunExecutionTree', () => {
  it('projects a pipeline as an ordered collaboration chain', () => {
    const nodes = buildCollaborationRunExecutionTree([
      step('research', '调研智能体', 'delegate'),
      step('review', '审阅智能体', 'review', ['research']),
      step('deliver', '交付智能体', 'synthesize', ['review'])
    ]);

    expect(nodes.map(({ depth, relation }) => ({ depth, relation }))).toEqual([
      { depth: 1, relation: '执行 · 独立任务' },
      { depth: 2, relation: '复核 · 接续 调研智能体' },
      { depth: 3, relation: '汇总 · 接续 审阅智能体' }
    ]);
  });

  it('shows parallel workers converging into one synthesis step', () => {
    const nodes = buildCollaborationRunExecutionTree([
      step('research', '调研智能体', 'delegate'),
      step('finance', '财务智能体', 'delegate'),
      step('deliver', '协调智能体', 'synthesize', ['research', 'finance'])
    ]);

    expect(nodes.map(({ depth, relation }) => ({ depth, relation }))).toEqual([
      { depth: 1, relation: '执行 · 独立任务' },
      { depth: 1, relation: '执行 · 独立任务' },
      { depth: 2, relation: '汇总 · 汇合 2 个步骤' }
    ]);
  });

  it('fails soft for legacy missing or cyclic dependencies without exposing ids', () => {
    const nodes = buildCollaborationRunExecutionTree([
      step('legacy-a', '甲智能体', 'delegate', ['missing-internal-id']),
      step('legacy-b', '乙智能体', 'review', ['legacy-c']),
      step('legacy-c', '丙智能体', 'review', ['legacy-b'])
    ]);

    expect(nodes.map((node) => node.depth)).toEqual([1, 1, 1]);
    expect(nodes.map((node) => node.relation).join(' ')).not.toContain('missing-internal-id');
    expect(nodes.map((node) => node.relation)).toEqual([
      '执行 · 独立任务',
      '复核 · 接续 丙智能体',
      '复核 · 接续 乙智能体'
    ]);
  });

  it('treats a null dependency list from legacy run data as empty', () => {
    const legacyStep = {
      ...step('legacy-root', '旧版智能体', 'delegate'),
      dependsOn: null
    } as unknown as CollaborationRunStepView;

    expect(buildCollaborationRunExecutionTree([legacyStep])).toEqual([
      {
        step: legacyStep,
        depth: 1,
        relation: '执行 · 独立任务'
      }
    ]);
  });
});
