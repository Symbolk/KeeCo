import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import CollaborationActivity from './CollaborationActivity';
import { collaborationActivities } from './collaborationTasks';
import type { SessionItemView } from './types';
afterEach(cleanup);
const item = (id: string, state: string, extra: Record<string, unknown> = {}): SessionItemView => ({
  itemId: `delegation:${id}`,
  sessionId: 'session',
  kind: 'call',
  parentItemId: null,
  revision: 1,
  throughCursor: 'cursor',
  audience: 'members',
  payload: {
    lastEventType: 'delegation.updated',
    delegationId: id,
    title: `任务 ${id}`,
    delegationState: state,
    ...extra
  }
});
describe('collaboration activity', () => {
  it('does not infer activities from prose or generic tool calls', () => {
    render(
      <CollaborationActivity
        items={[
          {
            ...item('a', 'settled'),
            kind: 'agent_message',
            payload: { text: 'all tasks complete' }
          }
        ]}
      />
    );
    expect(screen.queryByLabelText('协作活动')).toBeNull();
  });
  it('distinguishes completion, waiting, failure and invalid results and explains partial history', () => {
    render(
      <CollaborationActivity
        hasOlder
        items={[
          item('a', 'settled', { resultValid: true }),
          item('b', 'waiting_question', { waitFor: ['a', 'missing'], childRunId: 'child-run' }),
          item('c', 'failed', { failure: { message: '读取失败' } }),
          item('d', 'settled', { resultValid: false }),
          item('e', 'canceled')
        ]}
      />
    );
    fireEvent.click(screen.getByText('协作活动 · 已载入 5 项 · 完成 1 项 · 待关注 3 项'));
    expect(screen.getByText('任务 b · 等待答复')).toBeTruthy();
    expect(screen.getByText('任务 e · 已停止')).toBeTruthy();
    expect(screen.getByText(/仅统计已载入/)).toBeTruthy();
    fireEvent.click(screen.getByText('任务 b · 等待答复'));
    expect(screen.getByText('依赖任务：任务 a；未载入的任务')).toBeTruthy();
    expect(screen.getByText('执行记录：child-run')).toBeTruthy();
    fireEvent.click(screen.getByText('任务 c · 失败'));
    expect(screen.getByText('读取失败')).toBeTruthy();
  });
  it('replaces a task update without inflating counts and preserves nested run relationships', () => {
    expect(
      collaborationActivities([
        item('a', 'dispatched'),
        item('a', 'settled', { childRunId: 'child', parentRunId: 'parent' })
      ])
    ).toEqual([
      {
        id: 'a',
        title: '任务 a',
        state: 'settled',
        waits: [],
        runId: 'child',
        parentRunId: 'parent'
      }
    ]);
  });
});

it('keeps a join after both prerequisites and only connects the tasks present in the view', async () => {
  const { taskLayout } = await import('./TaskDependencyGraph');
  const tasks = collaborationActivities([
    item('join', 'pending', { waitFor: ['a', 'b', 'missing', 'a'] }),
    item('b', 'waiting_question', { waitFor: ['start'] }),
    item('start', 'settled'),
    item('a', 'settled', { waitFor: ['start'] })
  ]);
  const { columns, edges } = taskLayout(tasks);
  expect(columns.map((group) => group.map((task) => task.id))).toEqual([
    ['start'],
    ['b', 'a'],
    ['join']
  ]);
  expect(edges.map((edge) => [edge.source, edge.target])).toEqual([
    ['a', 'join'],
    ['b', 'join'],
    ['start', 'b'],
    ['start', 'a']
  ]);
});
it('opens task details from a graph node and preserves the recorded failure on the list', async () => {
  render(
    <CollaborationActivity
      items={[
        item('a', 'settled'),
        item('b', 'failed', { waitFor: ['a', 'unloaded'], failure: { message: '缺少归还记录' } })
      ]}
    />
  );
  fireEvent.click(screen.getByText(/协作活动 · 已载入/));
  fireEvent.click(screen.getByRole('tab', { name: '依赖图' }));
  // jsdom does not measure the canvas. Actual viewport sizing and focus are exercised in the browser.
  const graph = await screen.findByRole('region', { name: '任务依赖图' });
  const node = (await within(graph).findByText('任务 b')).closest('button')!;
  fireEvent.click(node);
  expect(screen.getByRole('region', { name: '任务详情' }).textContent).toContain('缺少归还记录');
  expect(screen.getByRole('region', { name: '任务详情' }).textContent).toContain(
    '任务 a；未载入的任务'
  );
  expect(screen.getByText('部分依赖任务不在当前视图中。')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '任务列表' }));
  expect(screen.getByText('任务 b · 失败')).toBeTruthy();
});
