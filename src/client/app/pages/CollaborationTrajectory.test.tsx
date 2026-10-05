import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import { CollaborationTrajectory } from './CollaborationTrajectory';

afterEach(cleanup);

function trajectoryRun(): CollaborationRunView {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    message: '请整理资料',
    status: 'succeeded',
    presentation: {
      lifecycle: 'terminal',
      stage: 3,
      label: '已完成',
      detail: '',
      activity: '',
      tone: 'success',
      allowedActions: []
    },
    strategy: 'supervisor',
    goal: { id: 'goal-1', title: '整理资料', outcome: '', successCriteria: [] },
    steps: [
      {
        id: 'step-1',
        role: 'delegate',
        status: 'succeeded',
        agentName: '资料助手',
        attempt: 1,
        dependsOn: [],
        agentLoop: {
          status: 'succeeded',
          turns: [
            {
              number: 1,
              steps: [
                {
                  kind: 'tool',
                  status: 'succeeded',
                  sequence: 1,
                  subject: 'search',
                  operation: 'query'
                }
              ]
            }
          ]
        }
      }
    ],
    result: { answer: '## 已整理完成\n\n内容。' },
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-09-26T00:00:00Z',
    updatedAt: '2026-09-26T00:00:01Z'
  };
}

it('projects the same durable reply into the trajectory and links KeeCo resources', () => {
  const run = trajectoryRun();
  const onOpen = vi.fn();
  render(<CollaborationTrajectory runs={[run, run]} onOpen={onOpen} />);
  expect(screen.getAllByText('第 1 轮')).toHaveLength(1);
  expect(screen.getByText('请整理资料')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '已整理完成' })).toBeTruthy();
  expect(screen.getByText('1 项调用')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '成果' }));
  expect(onOpen).toHaveBeenCalledWith('artifacts');
});

it('shows a corrected publication once and keeps its earlier draft in process history', () => {
  const run = trajectoryRun();
  run.steps = [];
  run.result = { answer: '更正后的结论：资料仍保留。' };
  run.planningOutputDeltas = [
    {
      kind: 'message',
      turn: 1,
      sequence: 1,
      text: '初步结论：资料已删除。',
      createdAt: run.createdAt
    },
    {
      kind: 'reasoning',
      turn: 1,
      sequence: 2,
      text: '核对了实际回执',
      createdAt: run.createdAt
    }
  ];

  render(<CollaborationTrajectory runs={[run]} onOpen={vi.fn()} />);

  const process = screen.getByRole('group', { name: '处理过程' }) as HTMLDetailsElement;
  expect(process.open).toBe(false);
  expect(screen.getByText('初步结论：资料已删除。').closest('details')).toBe(process);
  expect(screen.getAllByText('更正后的结论：资料仍保留。')).toHaveLength(1);
  expect(screen.getByText('核对了实际回执').closest('details')?.open).toBe(false);
});
