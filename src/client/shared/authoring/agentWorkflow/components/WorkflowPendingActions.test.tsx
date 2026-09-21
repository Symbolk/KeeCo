import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkflowPendingActions } from './WorkflowPendingActions';

const decideHumanTask = vi.fn().mockResolvedValue(undefined);
const signalEvent = vi.fn().mockResolvedValue(undefined);

vi.mock('@tlaic/shared/hooks', () => ({
  useDecideRuntimeHumanTask: () => ({
    isPending: false,
    mutateAsync: decideHumanTask
  }),
  useSignalRuntimeExecution: () => ({
    isPending: false,
    mutateAsync: signalEvent
  }),
  useAnswerRuntimeWorkflowQuestion: () => ({
    isPending: false,
    mutateAsync: vi.fn().mockResolvedValue(undefined)
  })
}));

vi.mock('../model/workflowRuntimeActions', () => ({
  createEventSignalEvidence: vi.fn(),
  createHumanTaskDecisionEvidence: vi.fn().mockImplementation((_task, approved: boolean) =>
    Promise.resolve({
      key: `human-decision:${approved ? 'approve' : 'reject'}:${'a'.repeat(24)}`,
      digest: `sha256:${'a'.repeat(64)}`
    })
  )
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('WorkflowPendingActions', () => {
  it('renders a redacted event wait without crashing or enabling an unsafe signal', () => {
    render(
      <AntApp>
        <WorkflowPendingActions
          executionId="execution-wait"
          nodeRuns={[]}
          waits={[
            {
              id: 'wait-redacted',
              executionId: 'execution-wait',
              nodeRunId: 'run-wait',
              pathId: 'path-wait',
              kind: 'event',
              status: 'pending',
              notBefore: '2026-07-30T12:00:00.000Z',
              deadline: '2099-07-31T13:00:00.000Z',
              version: 1,
              createdAt: '2026-07-30T12:00:00.000Z',
              updatedAt: '2026-07-30T12:00:00.000Z'
            }
          ]}
          humanTasks={[]}
        />
      </AntApp>
    );

    expect(screen.getByText('事件等待信息不完整，请刷新执行详情后重试')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: '发送事件并继续' }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(signalEvent).not.toHaveBeenCalled();
  });

  it('recognizes a question wait from the redacted requiresAnswer flag', () => {
    render(
      <AntApp>
        <WorkflowPendingActions
          executionId="execution-question"
          nodeRuns={[]}
          waits={[
            {
              id: 'wait-question',
              executionId: 'execution-question',
              nodeRunId: 'run-question',
              pathId: 'path-question',
              kind: 'event',
              status: 'pending',
              requiresAnswer: true,
              notBefore: '2026-07-30T12:00:00.000Z',
              deadline: '2099-07-31T13:00:00.000Z',
              version: 1,
              createdAt: '2026-07-30T12:00:00.000Z',
              updatedAt: '2026-07-30T12:00:00.000Z'
            }
          ]}
          humanTasks={[]}
        />
      </AntApp>
    );

    expect(screen.getByRole('textbox', { name: '问答回答' })).toBeTruthy();
  });

  it.each([
    { action: '通过', confirmation: '确认通过', approved: true, evidence: 'approve' },
    { action: '拒绝', confirmation: '确认拒绝', approved: false, evidence: 'reject' }
  ])(
    'submits $action from the pending action and refreshes its execution',
    async ({ action, confirmation, approved, evidence }) => {
      const onActionSettled = vi.fn().mockResolvedValue(undefined);

      render(
        <AntApp>
          <WorkflowPendingActions
            executionId="execution-approval"
            nodeRuns={[]}
            waits={[]}
            humanTasks={[
              {
                id: 'human-task-1',
                executionId: 'execution-approval',
                nodeRunId: 'run-approval',
                pathId: 'path-approval',
                policyRef: 'policy://tenant/default',
                approverUserIds: ['user-1'],
                approvalMode: 'any',
                decisionCount: 0,
                status: 'pending',
                hasDecision: false,
                decidedBy: '',
                deadline: '2099-07-31T13:00:00.000Z',
                version: 1,
                createdAt: '2026-07-30T12:00:00.400Z',
                updatedAt: '2026-07-30T12:00:00.420Z'
              }
            ]}
            onActionSettled={onActionSettled}
          />
        </AntApp>
      );

      fireEvent.click(screen.getByRole('button', { name: action }));
      fireEvent.click(await screen.findByRole('button', { name: confirmation }));

      await waitFor(() =>
        expect(decideHumanTask).toHaveBeenCalledWith({
          humanTaskId: 'human-task-1',
          body: {
            approved,
            decisionKey: `human-decision:${evidence}:${'a'.repeat(24)}`,
            decisionDigest: `sha256:${'a'.repeat(64)}`,
            expectedVersion: 1
          }
        })
      );
      expect(onActionSettled).toHaveBeenCalledTimes(1);
    }
  );
});
