import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { DebugDrawer } from './DebugDrawer';
import { createCatalogNode } from '../model/agentDraftFactory';

// UI projection of an already stored pure-data End result, not a model adapter or model test.
const facts = vi.hoisted(() => ({
  execution: {} as Record<string, unknown>,
  error: false,
  trigger: vi.fn(),
  compile: vi.fn(),
  readObservation: vi.fn(),
  readResult: vi.fn(),
  retry: vi.fn()
}));
const emptyObservation = { nodeRuns: [], waits: [], humanTasks: [], tokens: [], nodeIO: [] };
vi.mock('@keeco/shared/hooks', () => ({
  useCompileWorkflowDebugRuntimeRevision: () => ({ mutateAsync: facts.compile, isPending: false }),
  useTriggerWorkflowDebugRuntimeExecution: () => ({ mutateAsync: facts.trigger, isPending: false }),
  useCancelRuntimeExecution: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRuntimeExecution: (id?: string) => ({
    data: id && !facts.error ? facts.execution : undefined,
    isError: facts.error,
    refetch: facts.retry
  }),
  useRuntimeExecutionObservation: (id?: string) => {
    facts.readObservation(id);
    return { data: id ? emptyObservation : undefined, refetch: facts.retry };
  },
  useRuntimeExecutionResult: (id: string | undefined, options: { enabled: boolean }) => {
    facts.readResult(id, options.enabled);
    return {
      data:
        id && options.enabled
          ? { outputs: [{ nodeId: 'end', nodeKind: 'End', payload: { answer: '保存的数据结果' } }] }
          : undefined
    };
  },
  useAnswerRuntimeWorkflowQuestion: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDecideRuntimeHumanTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSignalRuntimeExecution: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.mock('@keeco/plugins/builtin/sessions/client/hooks/executions', () => ({
  useCompileWorkflowDebugRuntimeRevision: () => ({ mutateAsync: facts.compile, isPending: false }),
  useTriggerWorkflowDebugRuntimeExecution: () => ({ mutateAsync: facts.trigger, isPending: false }),
  useCancelRuntimeExecution: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRuntimeExecution: (id?: string) => ({
    data: id && !facts.error ? facts.execution : undefined,
    isError: facts.error,
    refetch: facts.retry
  }),
  useRuntimeExecutionObservation: (id?: string) => {
    facts.readObservation(id);
    return { data: id ? emptyObservation : undefined, refetch: facts.retry };
  },
  useRuntimeExecutionResult: (id: string | undefined, options: { enabled: boolean }) => {
    facts.readResult(id, options.enabled);
    return {
      data:
        id && options.enabled
          ? { outputs: [{ nodeId: 'end', nodeKind: 'End', payload: { answer: '保存的数据结果' } }] }
          : undefined
    };
  },
  useAnswerRuntimeWorkflowQuestion: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDecideRuntimeHumanTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSignalRuntimeExecution: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.mock('@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle', () => ({
  useCompileWorkflowDebugRuntimeRevision: () => ({ mutateAsync: facts.compile, isPending: false }),
  useTriggerWorkflowDebugRuntimeExecution: () => ({ mutateAsync: facts.trigger, isPending: false }),
  useCancelRuntimeExecution: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRuntimeExecution: (id?: string) => ({
    data: id && !facts.error ? facts.execution : undefined,
    isError: facts.error,
    refetch: facts.retry
  }),
  useRuntimeExecutionObservation: (id?: string) => {
    facts.readObservation(id);
    return { data: id ? emptyObservation : undefined, refetch: facts.retry };
  },
  useRuntimeExecutionResult: (id: string | undefined, options: { enabled: boolean }) => {
    facts.readResult(id, options.enabled);
    return {
      data:
        id && options.enabled
          ? { outputs: [{ nodeId: 'end', nodeKind: 'End', payload: { answer: '保存的数据结果' } }] }
          : undefined
    };
  },
  useAnswerRuntimeWorkflowQuestion: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDecideRuntimeHumanTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSignalRuntimeExecution: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  });
});
beforeEach(() => {
  facts.error = false;
  facts.execution = {
    id: 'saved-execution',
    workflowId: 'workflow',
    runtimeAuthority: 'debug',
    sessionId: 'saved-session',
    status: 'succeeded',
    version: 4
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const open = () => {
  const onExecutionChange = vi.fn();
  const onCreateSnapshot = vi.fn();
  const onRuntimeSnapshotChange = vi.fn();
  render(
    <App>
      <MemoryRouter>
        <DebugDrawer
          open
          presentation="panel"
          workflowId="workflow"
          resumeExecutionId="saved-execution"
          nodes={[createCatalogNode('Start', 'start'), createCatalogNode('End', 'end')]}
          schemas={[]}
          onClose={vi.fn()}
          onExecutionChange={onExecutionChange}
          onCreateSnapshot={onCreateSnapshot}
          onRuntimeSnapshotChange={onRuntimeSnapshotChange}
        />
      </MemoryRouter>
    </App>
  );
  return { onExecutionChange, onCreateSnapshot, onRuntimeSnapshotChange };
};
it('restores a stored result and session link without resubmitting or overlaying the current draft', async () => {
  const hooks = open();
  await screen.findByText('保存的数据结果');
  expect(screen.getByRole('link', { name: '查看会话' }).getAttribute('href')).toBe(
    '/session/saved-session'
  );
  expect(facts.trigger).not.toHaveBeenCalled();
  expect(facts.compile).not.toHaveBeenCalled();
  expect(hooks.onCreateSnapshot).not.toHaveBeenCalled();
  expect(hooks.onRuntimeSnapshotChange.mock.calls.every(([value]) => value === undefined)).toBe(
    true
  );
});
it('refuses a restored reference from another workflow before reading its results or interactions', async () => {
  facts.execution = { ...facts.execution, workflowId: 'other-workflow' };
  const hooks = open();
  await screen.findByText('此记录不是当前工作流的调试执行。');
  expect(screen.queryByText('保存的数据结果')).toBeNull();
  expect(screen.queryByRole('link', { name: '查看会话' })).toBeNull();
  expect(facts.readObservation.mock.calls.every(([id]) => id === undefined)).toBe(true);
  expect(facts.readResult.mock.calls.every(([, enabled]) => enabled === false)).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重新开始' }));
  await waitFor(() => expect(hooks.onExecutionChange).toHaveBeenCalledWith(undefined));
});
it('keeps an unavailable saved execution recoverable without submitting another task', async () => {
  facts.error = true;
  open();
  await screen.findByText('无法读取执行记录，请重试。');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(facts.retry).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '重新开始' })).toBeNull();
  expect(screen.getByRole('button', { name: '清空调试对话' }).hasAttribute('disabled')).toBe(true);
  expect(facts.trigger).not.toHaveBeenCalled();
});
