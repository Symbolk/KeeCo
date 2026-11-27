import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import WorkflowCallCard from './WorkflowCallCard';
import type { SessionCallOwner } from '@keeco/client-ui';

const api = vi.hoisted(() => vi.fn());
const command = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiQuery: api, apiCommand: command }));

const graph = {
  nodes: [
    { id: 'context', type: 'read', tool: 'plane.identity', depends_on: [] },
    {
      id: 'project',
      type: 'form',
      tool: 'plane.project.create',
      depends_on: ['context'],
      verify: 'plane.project.read'
    },
    {
      id: 'cycle',
      type: 'form',
      tool: 'plane.cycle.create',
      depends_on: ['project'],
      verify: 'plane.cycle.read'
    }
  ]
};
const owner = (extra: Partial<SessionCallOwner>): SessionCallOwner => ({
  sessionId: 'session',
  itemId: 'call:c1',
  runId: 'run-1',
  callId: 'call:c1',
  tool: 'plugin.native-1',
  identity: 'run_workflow',
  status: 'succeeded',
  ...extra
});
const steps = [
  { id: 'context', status: 'completed' },
  { id: 'project', status: 'completed' },
  { id: 'cycle', status: 'waiting_user' }
];
const show = (value: SessionCallOwner) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <WorkflowCallCard {...value} />
      </QueryClientProvider>
    </ConfigProvider>
  );
};
const card = () => screen.getByRole('dialog', { name: '执行步骤' });

beforeEach(() => {
  api.mockResolvedValue({ progress: null });
});

afterEach(() => {
  cleanup();
  api.mockReset();
  command.mockReset();
});

it('opens the waiting steps from a compact capsule and names the missing fields', async () => {
  show(
    owner({
      result: {
        status: 'waiting_user',
        graph,
        steps,
        handoff: { node: 'cycle', missing: ['description'] }
      }
    })
  );
  fireEvent.click(await screen.findByRole('button', { name: /执行步骤/ }));
  const stepList = await screen.findByRole('list', { name: '节点状态' });
  expect(within(stepList).getByText('cycle')).toBeTruthy();
  expect(screen.getByRole('button', { name: /执行步骤/ }).textContent).toContain(
    '等待你在原网页填写'
  );
  expect(card().textContent).toContain('还缺：description');
  expect(screen.queryByRole('region', { name: '工作流图' })).toBeNull();
  expect(api).toHaveBeenCalledWith(
    '/api/v1/runs/run-1/calls/call%3Ac1/progress',
    expect.any(Object)
  );
  const states = within(stepList)
    .getAllByRole('listitem')
    .map((item) => [
      item.querySelector('.sess-plan-text')!.textContent,
      item.getAttribute('data-state')
    ]);
  expect(states).toEqual([
    ['context', 'completed'],
    ['project', 'completed'],
    ['cycle', 'waiting_user']
  ]);
});

it('shows the host return receipt without submitting another conversation message', async () => {
  api.mockResolvedValue({
    progress: {
      result: {
        status: 'completed',
        graph,
        steps: steps.map((step) => ({ ...step, status: 'completed' }))
      }
    }
  });
  show(
    owner({
      result: {
        status: 'waiting_user',
        graph,
        steps,
        handoff: { node: 'cycle', missing: ['description'] }
      }
    })
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /执行步骤/ }).textContent).toContain('已完成 3/3')
  );
  expect(command).not.toHaveBeenCalled();
});

it('locates the waiting form in the original browser tab from its waiting step', async () => {
  const openBrowserResource = vi.fn().mockResolvedValue(undefined);
  command.mockResolvedValueOnce({ located: false });
  show(
    owner({
      openBrowserResource,
      result: {
        status: 'waiting_user',
        resourceId: 'resource',
        graph,
        steps,
        handoff: { id: 'handoff', node: 'cycle', missing: ['description'] }
      }
    })
  );
  fireEvent.click(await screen.findByRole('button', { name: /执行步骤/ }));
  const graphRegion = await screen.findByRole('list', { name: '节点状态' });
  // Reading a step does not take over the browser.
  fireEvent.click(within(graphRegion).getByText('project', { selector: '.sess-plan-text' }));
  expect(openBrowserResource).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '定位原网页表单' })).toBeNull();
  fireEvent.click(within(graphRegion).getByRole('button', { name: /cycle/ }));
  fireEvent.click(within(card()).getByRole('button', { name: '定位原网页表单' }));
  expect(openBrowserResource).toHaveBeenCalledExactlyOnceWith('resource');
  expect(await screen.findByText('表单当前不可定位，请在已打开的网页中核对。')).toBeTruthy();
  expect(command).toHaveBeenCalledExactlyOnceWith('/api/v1/interactions/resource/workflow-form', {
    sessionId: 'session',
    nodeId: 'cycle',
    handoffId: 'handoff'
  });
});

it('folds a finished run to one line until asked for the steps', async () => {
  show(
    owner({
      result: {
        status: 'completed',
        graph,
        steps: graph.nodes.map((node) => ({ id: node.id, status: 'completed' }))
      }
    })
  );
  const toggle = await screen.findByRole('button', { expanded: false });
  expect(toggle.textContent).toContain('已完成 3/3');
  expect(screen.queryByRole('list', { name: '节点状态' })).toBeNull();
  fireEvent.click(toggle);
  expect(await screen.findByRole('list', { name: '节点状态' })).toBeTruthy();
  expect(screen.getByRole('button', { expanded: true })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(toggle);
});

it('reads the live state of a running call', async () => {
  api.mockResolvedValue({
    progress: {
      graph,
      steps: { context: 'completed' },
      state: 'RUNNING',
      lastEvent: { type: 'page.bound', node: 'project' }
    }
  });
  const mounted = show(owner({ status: 'running' }));
  fireEvent.click(await screen.findByRole('button', { name: /执行步骤/ }));
  const graphRegion = await screen.findByRole('list', { name: '节点状态' });
  await waitFor(() => expect(api).toHaveBeenCalledOnce());
  expect(api.mock.calls[0]![0]).toBe('/api/v1/runs/run-1/calls/call%3Ac1/progress');
  expect(
    within(graphRegion)
      .getByText('project', { selector: '.sess-plan-text' })
      .closest('li')!
      .getAttribute('data-state')
  ).toBe('running');
  expect(screen.getByRole('button', { name: /执行步骤/ }).textContent).toContain('执行中');
  api.mockResolvedValueOnce({
    progress: {
      graph,
      state: 'HUMAN_ACTIVE',
      steps: { context: 'completed' },
      handoff: { node: 'project', missing: ['title'] }
    }
  });
  expect(await screen.findByText('还缺：title', {}, { timeout: 3500 })).toBeTruthy();
  mounted.unmount();
});

it('leaves the ordinary call row visible until the host has a graph to report', async () => {
  api.mockResolvedValue({ progress: null });
  show(owner({ status: 'running' }));
  await waitFor(() => expect(api).toHaveBeenCalledOnce());
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('list', { name: '节点状态' })).toBeNull();
});

it('renders nothing for a call that is not a workflow', () => {
  const container = show(owner({ identity: 'project.files.read', tool: 'project.files.read' }));
  expect(container.container.textContent).toBe('');
});

it('summarizes a conditional skip without implying the completed workflow is unfinished', () => {
  show(
    owner({
      result: {
        status: 'completed',
        steps: [
          { id: 'lookup', status: 'completed' },
          { id: 'update', status: 'skipped' }
        ]
      }
    })
  );
  expect(screen.getByRole('button', { expanded: false }).textContent).toContain(
    '已完成，跳过 1 个节点'
  );
});
