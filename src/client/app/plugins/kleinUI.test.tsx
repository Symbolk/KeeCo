import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { UISurfaceProvider } from '@keeco/shared/pluginUI/index';
import { createApplicationUI } from './runtime';
import RunTree from '../session/RunTree';
import SessionCallStatuses, { latestStatusCalls } from '../session/SessionCallStatuses';
import { SessionStatusRow } from '../session/SessionStatusRow';
import type { SessionItemView } from '../session/types';

it('mounts the latest workflow in the footer, not the transcript, and removes it when disabled', async () => {
  const runtime = createApplicationUI({
    bindings: [
      { pluginKey: 'keeco.klein', version: '0.1.0', active: true, generation: 'klein-test' }
    ]
  });
  const queryClient = new QueryClient();
  const item: SessionItemView = {
    sessionId: 'consumer',
    itemId: 'native-call:run:tool:c1',
    kind: 'call',
    parentItemId: null,
    revision: 1,
    throughCursor: 'cursor',
    audience: 'members',
    payload: {
      runId: 'run',
      callId: 'tool:c1',
      tool: 'plugin.native-records',
      status: 'succeeded',
      detail: JSON.stringify({
        parameters: JSON.stringify({ operation: 'run_workflow' }),
        output: JSON.stringify({
          isError: false,
          value: {
            status: 'waiting_user',
            handoff: { node: 'record', reason: 'requested' },
            steps: [{ id: 'record', status: 'waiting_user' }]
          }
        })
      })
    }
  };
  const row = (enabled: boolean) => (
    <QueryClientProvider client={queryClient}>
      <UISurfaceProvider value={runtime.registry}>
        <RunTree item={item} executionRelation callExtensions={enabled} />
        <SessionStatusRow
          plan={null}
          members={undefined}
          tasks={undefined}
          onOpenMember={() => {}}
          onOpenTasks={() => {}}
        >
          {enabled ? <SessionCallStatuses calls={latestStatusCalls([item])} /> : null}
        </SessionStatusRow>
      </UISurfaceProvider>
    </QueryClientProvider>
  );
  try {
    await runtime.ready;
    const view = render(row(false));
    expect(screen.queryByLabelText('工作流执行')).toBeNull();
    view.rerender(row(true));
    const card = await screen.findByLabelText('工作流执行');
    expect(card.textContent).toContain('等待原网页接管');
    expect(card.closest('.sess-status-row')).toBeTruthy();
    expect(screen.getAllByLabelText('工作流执行')).toHaveLength(1);
    expect(screen.getAllByRole('button', { expanded: false }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('region', { name: '工作流图' })).toBeNull();
    await act(() => runtime.reconcile({ bindings: [] }));
    expect(screen.queryByLabelText('工作流执行')).toBeNull();
    expect(screen.getAllByRole('button', { expanded: false }).length).toBeGreaterThan(0);
  } finally {
    await runtime.dispose();
    queryClient.clear();
  }
});

it('renders the real draft result in the step list and shows each node’s own evidence gap', async () => {
  const runtime = createApplicationUI({
    bindings: [
      { pluginKey: 'keeco.klein', version: '0.1.0', active: true, generation: 'klein-draft-test' }
    ]
  });
  const item: SessionItemView = {
    sessionId: 'author',
    itemId: 'native-call:run:tool:draft',
    kind: 'call',
    parentItemId: null,
    revision: 1,
    throughCursor: 'cursor',
    audience: 'members',
    payload: {
      runId: 'run',
      callId: 'tool:draft',
      tool: 'klein.draft',
      status: 'succeeded',
      detail: JSON.stringify({
        output: JSON.stringify({
          status: 'incomplete_draft',
          workflow: {
            schema: 'mcp.workflow/2',
            nodes: [
              { id: 'find', type: 'read', tool: 'find' },
              {
                id: 'create',
                type: 'form',
                tool: 'unresolved_create_action',
                depends_on: ['find']
              }
            ]
          },
          catalog: { tools: [{ name: 'find' }] },
          missing: [
            { node: 'find', kind: 'page' },
            {
              node: 'create',
              kind: 'request',
              reason: 'request_unresolved',
              operation: { method: 'POST', path: '/records' },
              locations: [{ path: 'src/api/records.ts', start: 17, end: 19 }]
            }
          ]
        })
      })
    }
  };
  try {
    await runtime.ready;
    render(
      <UISurfaceProvider value={runtime.registry}>
        <SessionStatusRow
          plan={null}
          members={undefined}
          tasks={undefined}
          onOpenMember={() => {}}
          onOpenTasks={() => {}}
        >
          <SessionCallStatuses
            calls={latestStatusCalls([{ ...item, itemId: 'older-draft' }, item])}
          />
        </SessionStatusRow>
      </UISurfaceProvider>
    );
    const capsule = await screen.findByRole('button', { name: /流程草稿/ });
    expect(screen.queryByRole('list', { name: '节点状态' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /流程草稿/ })).toHaveLength(1);
    expect(capsule.closest('.sess-status-row')).toBeTruthy();
    expect(capsule.textContent).toContain('待补证据 2 项');
    fireEvent.click(capsule);
    const card = await screen.findByRole('dialog', { name: '流程草稿' });
    const steps = within(card).getByRole('list', { name: '节点状态' });
    expect(within(steps).getByText('create')).toBeTruthy();
    expect(within(card).getByText('页面证据')).toBeTruthy();
    expect(within(card).queryByText('接口未识别')).toBeNull();
    fireEvent.click(within(steps).getByRole('button', { name: /create/ }));
    expect(within(card).queryByText('页面证据')).toBeNull();
    expect(within(card).getByText('接口未识别')).toBeTruthy();
    expect(within(card).getByText('POST /records')).toBeTruthy();
    expect(within(card).getByText('src/api/records.ts:17–19')).toBeTruthy();
    expect(within(card).queryByText('unresolved_create_action')).toBeNull();
  } finally {
    await act(() => runtime.dispose());
  }
});
