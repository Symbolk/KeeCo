import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import { CollaborationTrajectory } from './CollaborationTrajectory';

afterEach(cleanup);

it('projects the same durable reply into the trajectory and links KeeCo resources', () => {
  const run: CollaborationRunView = {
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
  const onOpen = vi.fn();
  render(<CollaborationTrajectory runs={[run, run]} onOpen={onOpen} />);
  expect(screen.getAllByText('第 1 轮')).toHaveLength(1);
  expect(screen.getByText('请整理资料')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '已整理完成' })).toBeTruthy();
  expect(screen.getByText('1 项调用')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '成果' }));
  expect(onOpen).toHaveBeenCalledWith('artifacts');
});
