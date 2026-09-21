import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import { CollaborationRuntimeProcess } from './CollaborationRuntimeProcess';

afterEach(cleanup);

it('uses real Harness counters, keeps the same call on updates and stops animation while paused', () => {
  const run = {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    status: 'running',
    strategy: 'supervisor',
    steps: [],
    goal: { id: 'goal-1', title: '真实进度', outcome: '', successCriteria: [] },
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-09-06T00:00:00Z',
    updatedAt: '2026-09-06T00:01:00Z',
    presentation: {
      lifecycle: 'active',
      stage: 2,
      label: '执行中',
      detail: '',
      activity: '',
      tone: 'running',
      allowedActions: ['pause']
    },
    activities: [
      {
        activityId: 'call-1',
        kind: 'plugin',
        status: 'running',
        revision: 1,
        process: {
          attribution: { name: 'Office', vendor: 'KeeCo', version: '1' },
          method: 'invoke',
          status: 'invoking',
          copyKey: {
            contractId: 'harness.tool.v1',
            contractVersion: 'v1',
            method: 'invoke',
            status: 'invoking'
          },
          copy: { 'zh-CN': '正在写入文档' },
          progress: { completed: 2, total: 5 }
        }
      }
    ]
  } as CollaborationRunView;
  const onOpenPlugins = vi.fn();
  const { rerender, container } = render(
    <CollaborationRuntimeProcess run={run} onOpenPlugins={onOpenPlugins} />
  );
  const progress = screen.getByRole('progressbar', { name: '当前运行进度' });
  expect(progress.getAttribute('aria-valuenow')).toBe('2');
  expect(progress.getAttribute('aria-valuemax')).toBe('5');
  const identity = container.querySelector('[data-runtime-activity-id="call-1"]');
  const updated = structuredClone(run);
  updated.activities![0]!.revision = 2;
  updated.activities![0]!.process!.progress!.completed = 4;
  rerender(<CollaborationRuntimeProcess run={updated} onOpenPlugins={onOpenPlugins} />);
  expect(container.querySelector('[data-runtime-activity-id="call-1"]')).toBe(identity);
  expect(progress.getAttribute('aria-valuenow')).toBe('4');
  fireEvent.click(container.querySelector('summary')!);
  fireEvent.click(screen.getByRole('button', { name: '查看本轮插件' }));
  expect(onOpenPlugins).toHaveBeenCalledOnce();
  rerender(<CollaborationRuntimeProcess run={{ ...updated, status: 'paused' }} />);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByText('已处理 4 / 5')).toBeTruthy();
  updated.activities![0]!.status = 'succeeded';
  updated.activities![0]!.process!.status = 'completed';
  rerender(<CollaborationRuntimeProcess run={{ ...updated, status: 'succeeded' }} />);
  expect(screen.getByText('调用已返回')).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
});

it('does not fabricate a readiness or progress card without Harness records', () => {
  render(
    <CollaborationRuntimeProcess run={{ activities: [] } as unknown as CollaborationRunView} />
  );
  expect(screen.queryByLabelText('运行与能力')).toBeNull();
});
