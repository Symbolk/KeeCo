import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ExecutionGraphOverlay } from './ExecutionGraphOverlay';

describe('ExecutionGraphOverlay', () => {
  it('presents governed runtime states without leaking internal status vocabulary', () => {
    render(
      <ExecutionGraphOverlay
        nodeRuns={[
          {
            id: 'run-1',
            nodeId: 'model-1',
            nodeKind: 'ModelCall',
            pathId: `sha256:${'c'.repeat(64)}`,
            parentPathId: `sha256:${'b'.repeat(64)}`,
            parentIteration: 0,
            iteration: 2,
            status: 'waiting',
            attemptNumber: 2,
            version: 1
          }
        ]}
        overlay={[
          {
            nodeRunId: 'run-1',
            nodeId: 'model-1',
            pathId: `sha256:${'c'.repeat(64)}`,
            parentPathId: `sha256:${'b'.repeat(64)}`,
            parentIteration: 0,
            iteration: 2,
            status: 'waiting',
            attemptNumber: 2,
            waiting: true,
            humanReview: true,
            retrying: true,
            compensating: false,
            latencyMillis: 1200,
            tokenStatus: 'unavailable',
            costStatus: 'unavailable',
            resourceStatus: 'unavailable',
            unavailableReason: 'no public usage port'
          }
        ]}
        linkages={[
          { kind: 'runtime_revision', status: 'available', refId: 'rr-1' },
          {
            kind: 'trace',
            status: 'unavailable',
            reason: 'no public usage/trace observation port bound to execution projection'
          }
        ]}
        waitingNodeRunIds={['run-1']}
        humanTaskNodeRunIds={['run-1']}
      />
    );

    expect(screen.queryByText('model-1')).toBeNull();
    expect(screen.getByText('等待输入')).toBeTruthy();
    expect(screen.getByText('大模型调用')).toBeTruthy();
    expect(screen.getByText('人工审批')).toBeTruthy();
    expect(screen.getByText('第 2 次尝试')).toBeTruthy();
    expect(screen.getByText('第 3 轮 · 父级第 1 轮')).toBeTruthy();
    expect(screen.getByText('耗时 1.2 秒')).toBeTruthy();
    expect(screen.getByText('用量数据暂未接入')).toBeTruthy();
    expect(screen.getByText('暂无调用链路')).toBeTruthy();
    expect(screen.queryByText(/unavailable/)).toBeNull();
  });
});
