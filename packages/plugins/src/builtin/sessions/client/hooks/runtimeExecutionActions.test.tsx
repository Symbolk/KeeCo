import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  WorkflowExecutionObservationView,
  WorkflowHumanTaskView,
  WorkflowWaitSubscriptionView
} from '@keeco/shared/api';
import { setClientApp } from '@keeco/shared/api/clientApp';
import { markSessionAbsent, markSessionPresent } from '@keeco/shared/api/session';
import { useDecideRuntimeHumanTask, useSignalRuntimeExecution } from './executions';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';

const fetchMock = vi.fn();

function wrapper(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const pendingWait: WorkflowWaitSubscriptionView = {
  id: 'wait-1',
  executionId: 'execution-1',
  nodeRunId: 'run-wait',
  pathId: 'path-1',
  kind: 'event',
  subscriptionKey: 'customer.reply',
  status: 'pending',
  notBefore: '2026-07-31T00:00:00Z',
  deadline: '2026-08-01T00:00:00Z',
  version: 3,
  createdAt: '2026-07-31T00:00:00Z',
  updatedAt: '2026-07-31T00:00:00Z'
};

const pendingTask: WorkflowHumanTaskView = {
  id: 'human-task-1',
  executionId: 'execution-1',
  nodeRunId: 'run-review',
  pathId: 'path-1',
  policyRef: 'support.refund',
  approverUserIds: ['reviewer-1'],
  approvalMode: 'any',
  decisionCount: 0,
  status: 'pending',
  decidedBy: '',
  deadline: '2026-08-01T00:00:00Z',
  version: 5,
  createdAt: '2026-07-31T00:00:00Z',
  updatedAt: '2026-07-31T00:00:00Z'
};

function observation(): WorkflowExecutionObservationView {
  return {
    execution: {
      id: 'execution-1',
      tenantId: 'tenant-1',
      deliveryId: 'delivery-1',
      runtimeRevisionId: 'runtime-revision-1',
      runtimeRevisionDigest: `sha256:${'a'.repeat(64)}`,
      workflowPlanDigest: `sha256:${'b'.repeat(64)}`,
      rootExecutionId: 'execution-1',
      depth: 0,
      status: 'waiting',
      deadline: '2026-08-01T00:00:00Z',
      failureCode: '',
      version: 2,
      createdAt: '2026-07-31T00:00:00Z',
      updatedAt: '2026-07-31T00:00:00Z'
    },
    nodeRuns: [],
    tokens: [],
    checkpoints: [],
    waits: [pendingWait],
    humanTasks: [pendingTask],
    effects: [],
    timeline: [],
    nodeIO: [],
    summary: {
      nodeCount: 2,
      runningCount: 0,
      waitingCount: 2,
      failedCount: 0,
      retryCount: 0,
      checkpointCount: 0,
      effectCount: 0,
      selectedPathIds: ['path-1'],
      unifiedStatus: 'waiting'
    }
  };
}

describe('runtime execution action hooks', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setClientApp('admin');
  });

  afterEach(() => {
    cleanup();
    fetchMock.mockReset();
    markSessionAbsent();
    vi.unstubAllGlobals();
  });

  it('updates the cached observation after an event signal and a human decision', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    const observationKey = queryKeys.runtimeExecutions.observation('execution-1');
    queryClient.setQueryData(observationKey, observation());

    const signalledWait: WorkflowWaitSubscriptionView = {
      ...pendingWait,
      status: 'signalled',
      hasSignalDigest: true,
      version: 4
    };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(signalledWait), { status: 200 }));
    const signal = renderHook(() => useSignalRuntimeExecution(), {
      wrapper: wrapper(queryClient)
    });

    await act(async () => {
      await signal.result.current.mutateAsync({
        executionId: 'execution-1',
        body: {
          waitSubscriptionId: 'wait-1',
          signalKey: 'manual-signal:abc123',
          signalDigest: `sha256:${'c'.repeat(64)}`,
          expectedVersion: 3
        }
      });
    });

    expect(
      queryClient.getQueryData<WorkflowExecutionObservationView>(observationKey)?.waits[0]
    ).toEqual(signalledWait);

    const approvedTask: WorkflowHumanTaskView = {
      ...pendingTask,
      status: 'approved',
      hasDecision: true,
      decidedBy: 'user-1',
      version: 6
    };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(approvedTask), { status: 200 }));
    const decision = renderHook(() => useDecideRuntimeHumanTask(), {
      wrapper: wrapper(queryClient)
    });

    await act(async () => {
      await decision.result.current.mutateAsync({
        humanTaskId: 'human-task-1',
        body: {
          approved: true,
          decisionKey: 'human-decision:approve:abc123',
          decisionDigest: `sha256:${'d'.repeat(64)}`,
          expectedVersion: 5
        }
      });
    });

    expect(
      queryClient.getQueryData<WorkflowExecutionObservationView>(observationKey)?.humanTasks[0]
    ).toEqual(approvedTask);
    expect(queryClient.getQueryState(observationKey)?.isInvalidated).toBe(true);
  });
});
