import { describe, expect, it, vi } from 'vitest';
import type { WorkflowNodeRuntimeState } from '../model/workflowExecutionPresentation';
import { createWorkflowRuntimeNodeStore } from './workflowRuntimeNodeStore';

describe('workflow runtime node store', () => {
  it('notifies only nodes whose visible runtime state changed', () => {
    const first = new Map<string, WorkflowNodeRuntimeState>([
      [
        'running',
        {
          status: 'running',
          attemptNumber: 1,
          nodeRunId: 'run-1',
          usage: { promptTokens: 12 },
          io: { redacted: true, policy: 'debug-safe-preview' }
        }
      ],
      ['waiting', { status: 'waiting', attemptNumber: 1, nodeRunId: 'run-2' }]
    ]);
    const store = createWorkflowRuntimeNodeStore(first);
    const runningListener = vi.fn();
    const waitingListener = vi.fn();
    store.subscribe('running', runningListener);
    store.subscribe('waiting', waitingListener);
    const stableWaiting = store.get('waiting');

    store.replace(
      new Map([
        [
          'running',
          {
            status: 'succeeded',
            attemptNumber: 1,
            nodeRunId: 'run-1',
            latencyMillis: 240,
            usage: { promptTokens: 12 },
            io: { redacted: true, policy: 'debug-safe-preview' }
          }
        ],
        ['waiting', { status: 'waiting', attemptNumber: 1, nodeRunId: 'run-2' }]
      ])
    );

    expect(runningListener).toHaveBeenCalledTimes(1);
    expect(waitingListener).not.toHaveBeenCalled();
    expect(store.get('waiting')).toBe(stableWaiting);
  });

  it('notifies a node subscriber when that runtime node disappears', () => {
    const store = createWorkflowRuntimeNodeStore(
      new Map([['node-1', { status: 'running', attemptNumber: 1 }]])
    );
    const listener = vi.fn();
    store.subscribe('node-1', listener);

    store.replace(new Map());

    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get('node-1')).toBeUndefined();
  });
});
