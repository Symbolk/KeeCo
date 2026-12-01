import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentExecutionObservationView,
  AgentExecutionView,
  WorkflowExecutionObservationView,
  WorkflowExecutionView
} from '@keeco/shared/api';
import { setClientApp } from '@keeco/shared/api/clientApp';
import { markSessionAbsent, markSessionPresent } from '@keeco/shared/api/session';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';
import {
  useAgentExecution,
  useAgentExecutionObservation,
  useRuntimeExecution,
  useRuntimeExecutionObservation,
  useRuntimeExecutions
} from './executions';

const fetchMock = vi.fn();

function wrapper(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

function workflowExecution(status: WorkflowExecutionView['status']): WorkflowExecutionView {
  return {
    id: 'execution-1',
    tenantId: 'tenant-1',
    deliveryId: 'delivery-1',
    runtimeRevisionId: 'runtime-revision-1',
    runtimeRevisionDigest: `sha256:${'a'.repeat(64)}`,
    workflowPlanDigest: `sha256:${'b'.repeat(64)}`,
    rootExecutionId: 'execution-1',
    depth: 0,
    status,
    deadline: '2026-08-01T00:00:00Z',
    failureCode: '',
    version: 2,
    createdAt: '2026-07-31T00:00:00Z',
    updatedAt: '2026-07-31T00:00:00Z'
  };
}

function agentExecution(status: AgentExecutionView['status']): AgentExecutionView {
  return {
    id: 'agent-1',
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    runtimeRevisionId: 'runtime-revision-1',
    runtimeAuthority: 'production',
    runtimeRevisionDigest: `sha256:${'a'.repeat(64)}`,
    agentPlanDigest: `sha256:${'b'.repeat(64)}`,
    triggerId: 'trigger-1',
    triggerKind: 'manual',
    runtimeSessionId: 'session-1',
    conversationId: 'conversation-1',
    status,
    failureCode: '',
    deadline: null,
    attemptCount: 1,
    maxAttempts: null,
    version: 1,
    createdAt: '2026-07-31T00:00:00Z',
    updatedAt: '2026-07-31T00:00:00Z'
  };
}

function workflowObservation(status: WorkflowExecutionView['status']) {
  const execution = workflowExecution(status);
  return {
    execution,
    nodeRuns: [],
    tokens: [],
    checkpoints: [],
    waits: [],
    humanTasks: [],
    effects: [],
    timeline: [],
    nodeIO: [],
    summary: {
      nodeCount: 2,
      runningCount: status === 'running' ? 1 : 0,
      waitingCount: 0,
      failedCount: 0,
      retryCount: 0,
      checkpointCount: 0,
      effectCount: 0,
      selectedPathIds: ['path-1'],
      unifiedStatus: status
    }
  } satisfies WorkflowExecutionObservationView;
}

function agentObservation(status: AgentExecutionView['status']) {
  return {
    execution: agentExecution(status),
    operations: []
  } satisfies AgentExecutionObservationView;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('execution polling hooks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setClientApp('admin');
  });

  afterEach(() => {
    cleanup();
    fetchMock.mockReset();
    markSessionAbsent();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('keeps polling a live workflow execution and stops at its terminal state', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    fetchMock.mockImplementation(async () => jsonResponse(workflowExecution('running')));
    renderHook(() => useRuntimeExecution('execution-1'), { wrapper: wrapper(queryClient) });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockImplementation(async () => jsonResponse(workflowExecution('succeeded')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('stops the workflow execution poll at a permanent read failure', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    fetchMock.mockResolvedValue(new Response('gone', { status: 404 }));
    renderHook(() => useRuntimeExecution('execution-1'), { wrapper: wrapper(queryClient) });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops the workflow observation poll once its embedded execution settles', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    fetchMock.mockImplementation(async () => jsonResponse(workflowObservation('running')));
    renderHook(() => useRuntimeExecutionObservation('execution-1'), {
      wrapper: wrapper(queryClient)
    });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockImplementation(async () => jsonResponse(workflowObservation('succeeded')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('stops the agent observation poll at its terminal state', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    fetchMock.mockResolvedValue(jsonResponse(agentObservation('succeeded')));
    renderHook(() => useAgentExecutionObservation('agent-1'), { wrapper: wrapper(queryClient) });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('pauses the executions list while every visible run is terminal', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    fetchMock.mockImplementation(async () =>
      jsonResponse({ items: [workflowExecution('succeeded')] })
    );
    renderHook(() => useRuntimeExecutions(), { wrapper: wrapper(queryClient) });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockImplementation(async () =>
      jsonResponse({ items: [workflowExecution('running')] })
    );
    // Invalidation still refetches a query whose interval stopped; a new run
    // reaching the list through a trigger mutation must surface immediately.
    await queryClient.invalidateQueries({ queryKey: queryKeys.runtimeExecutions.list(undefined) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
