import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import { CollaborationPlanningPreparation } from './CollaborationPlanningPreparation';
afterEach(cleanup);
function run(): CollaborationRunView {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    strategy: 'supervisor',
    status: 'planning',
    goal: { id: 'goal', title: '整理文档', outcome: '', successCriteria: [] },
    presentation: {
      lifecycle: 'active',
      stage: 1,
      label: '正在处理',
      detail: '',
      activity: '',
      tone: 'info',
      allowedActions: []
    },
    steps: [],
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-09-08T02:00:00Z',
    updatedAt: '2026-09-08T02:00:05Z'
  };
}
describe('planning preparation visibility', () => {
  const preparingRun = (): CollaborationRunView => ({
    ...run(),
    status: 'planning',
    steps: [],
    planningOutputDeltas: undefined,
    result: undefined,
    createdAt: '2026-09-08T02:00:00Z',
    updatedAt: '2026-09-08T02:00:05Z'
  });

  it('shows preparation before any model reasoning, message or tool call exists', () => {
    render(<CollaborationPlanningPreparation history={false} run={preparingRun()} />);
    expect(screen.getAllByText('已收到任务，正在准备规划').length).toBeGreaterThan(0);
    expect(screen.queryByText('准备模型')).toBeNull();
  });

  it('shows observed stages and their durations, then retains them after model output starts', () => {
    const current = preparingRun();
    current.preparationStages = [
      { sequence: 2, stage: 'context', createdAt: '2026-09-08T02:00:01Z' },
      { sequence: 3, stage: 'model', createdAt: '2026-09-08T02:00:03Z' }
    ];
    const { rerender } = render(<CollaborationPlanningPreparation history={false} run={current} />);
    const stages = screen.getByRole('list', { name: '启动准备阶段' });
    expect(within(stages).getByLabelText('整理上下文与材料耗时').textContent).toBe('2.0 秒');
    expect(within(stages).getByText('准备模型').closest('li')?.className).toBe('is-running');
    rerender(
      <CollaborationPlanningPreparation
        history={false}
        run={{
          ...current,
          planningOutputDeltas: [
            {
              sequence: 4,
              kind: 'reasoning',
              turn: 1,
              text: '开始规划',
              createdAt: '2026-09-08T02:00:05Z'
            }
          ]
        }}
      />
    );
    expect(screen.getByText('准备完成')).toBeTruthy();
    expect(stages.closest('details')?.open).toBe(false);
    expect(within(stages).getByLabelText('准备模型耗时').textContent).toBe('2.0 秒');
  });

  it('does not reuse a previous attempt completion when the same run retries', () => {
    const current = preparingRun();
    current.preparationStages = [
      { sequence: 2, stage: 'capabilities', createdAt: '2026-09-08T02:00:01Z' },
      { sequence: 3, stage: 'ready', createdAt: '2026-09-08T02:00:02Z' },
      { sequence: 5, stage: 'capabilities', createdAt: '2026-09-08T02:01:00Z' },
      { sequence: 6, stage: 'model', createdAt: '2026-09-08T02:01:01Z' }
    ];
    current.planningOutputDeltas = [
      {
        sequence: 4,
        kind: 'reasoning',
        turn: 1,
        text: '上次输出',
        createdAt: '2026-09-08T02:00:02Z'
      }
    ];
    render(<CollaborationPlanningPreparation history={false} run={current} />);
    expect(screen.queryByText('准备完成')).toBeNull();
    const stages = screen.getByRole('list', { name: '启动准备阶段' });
    expect(within(stages).getByText('准备模型').closest('li')?.className).toBe('is-running');
  });

  it('keeps completed stage details accessible through the shared process disclosure', () => {
    const current = preparingRun();
    current.preparationStages = [
      { sequence: 2, stage: 'context', createdAt: '2026-09-08T02:00:01Z' },
      { sequence: 3, stage: 'ready', createdAt: '2026-09-08T02:00:05Z' }
    ];
    render(<CollaborationPlanningPreparation history={false} run={current} />);
    const summary = screen.getByLabelText('启动准备：准备完成');
    const details = summary.closest('details');
    expect(details?.open).toBe(false);
    expect(screen.getByLabelText('启动准备总耗时').textContent).toBe('5.0 秒');
    fireEvent.click(summary);
    expect(details?.open).toBe(true);
    const stages = screen.getByRole('list', { name: '启动准备阶段' });
    expect(within(stages).getByLabelText('整理上下文与材料耗时').textContent).toBe('4.0 秒');
    fireEvent.click(summary);
    expect(details?.open).toBe(false);
  });

  it.each(['failed', 'cancelled', 'interrupted'] as const)(
    'stops preparation after %s without claiming success',
    (status) => {
      const current = preparingRun();
      current.preparationStages = [
        { sequence: 2, stage: 'waiting_model', createdAt: '2026-09-08T02:00:03Z' }
      ];
      render(<CollaborationPlanningPreparation history={false} run={{ ...current, status }} />);
      expect(screen.getByText('准备已结束')).toBeTruthy();
      const stages = screen.getByRole('list', { name: '启动准备阶段' });
      expect(within(stages).getByText('等待模型开始输出').closest('li')?.className).toBe(
        'is-stopped'
      );
      expect(within(stages).queryByText('进行中')).toBeNull();
      expect(screen.queryByText('准备完成')).toBeNull();
    }
  );
});
