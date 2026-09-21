import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { CollaborationRunActivityView } from '@tlaic/shared/api';
import { PluginUsageDetails, pluginUsageGroups } from './PluginUsageDetails';

afterEach(cleanup);

function cleanupActivity(): CollaborationRunActivityView {
  return {
    activityId: 'detach-1',
    usageId: 'usage-1',
    revision: 5,
    scope: 'run',
    kind: 'plugin',
    status: 'running',
    title: '文档检索',
    lifecycle: {
      usageId: 'usage-1',
      action: 'detach',
      phase: 'draining',
      settlement: 'attention_required',
      reason: 'execution_end',
      attentionCode: 'cancel_unconfirmed',
      transitions: [
        {
          revision: 1,
          phase: 'requested',
          settlement: 'pending',
          occurredAt: '2026-08-28T00:00:00Z'
        },
        {
          revision: 2,
          phase: 'draining',
          settlement: 'attention_required',
          occurredAt: '2026-08-28T00:00:01Z'
        }
      ]
    }
  };
}

it('groups invocation and cleanup without collapsing separate calls or reattachments', () => {
  const call: CollaborationRunActivityView = {
    activityId: 'call-1',
    usageId: 'usage-1',
    revision: 2,
    kind: 'tool',
    status: 'succeeded',
    title: '检索资料'
  };
  const activities = [
    call,
    { ...call, revision: 1, status: 'running' as const },
    { ...call, activityId: 'call-2' },
    cleanupActivity(),
    { ...call, activityId: 'call-3', usageId: 'usage-2' }
  ];
  const groups = pluginUsageGroups(activities);
  expect(groups).toHaveLength(2);
  expect(groups[0].calls).toBe(2);
  expect(groups[0].entries.find((entry) => entry.activityId === 'call-1')?.status).toBe(
    'succeeded'
  );
  render(<PluginUsageDetails activities={activities} />);
  expect(screen.getAllByText('检索资料')).toHaveLength(3);
  expect(screen.getByText(/清理待确认/)).toBeTruthy();
  expect(screen.getByText('生命周期记录（2）')).toBeTruthy();
  expect(screen.getByText(/本次绑定仍待释放/)).toBeTruthy();
});
