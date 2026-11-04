import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import ProcessDisclosure from './ProcessDisclosure';
import type { ProcessEntry, TimelineEntry } from './timelinePresentation';
import type { SessionItemView } from './types';
afterEach(cleanup);
const item = (id: string, status: string, extra = {}): SessionItemView => ({
  itemId: id,
  sessionId: 'session',
  kind: 'call',
  parentItemId: null,
  revision: 1,
  throughCursor: '1',
  audience: 'members',
  payload: { tool: 'exec_command', status, runId: 'current', ...extra }
});
const processOf = (items: SessionItemView[]): ProcessEntry => ({
  kind: 'process',
  key: 'turn',
  entries: items.filter((entry) => !entry.parentItemId).map((item) => ({ kind: 'item', item })),
  settled: false,
  running: true,
  attention: false
});
const renderEntry = (entry: TimelineEntry) =>
  entry.kind === 'item' ? <p key={entry.item.itemId}>{entry.item.itemId}</p> : null;
it('opens live steps and preserves their nodes and fold choice through settlement', () => {
  const items = [item('普通步骤', 'succeeded')];
  const process = processOf(items);
  const view = render(
    <ProcessDisclosure process={process} items={items} renderEntry={renderEntry} />
  );
  expect(screen.getByRole('button').textContent).toContain('运行命令 1 次');
  const original = screen.getByText('普通步骤');
  view.rerender(
    <ProcessDisclosure
      process={{ ...process, settled: true, running: false }}
      items={items}
      renderEntry={renderEntry}
    />
  );
  expect(screen.getByText('普通步骤')).toBe(original);
  expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByRole('button'));
  view.rerender(
    <ProcessDisclosure
      process={{ ...process, settled: true, running: false }}
      items={items}
      renderEntry={renderEntry}
    />
  );
  expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('普通步骤')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('普通步骤')).toBeTruthy();
});
it('keeps a failed step visible at its original position even if the turn succeeds', () => {
  const items = [item('已完成步骤', 'succeeded'), item('失败步骤', 'failed')];
  render(
    <ProcessDisclosure
      process={{ ...processOf(items), settled: true, running: false, outcome: 'succeeded' }}
      items={items}
      renderEntry={renderEntry}
    />
  );
  expect(screen.getByText('失败步骤')).toBeTruthy();
  expect(screen.queryByText('已完成步骤')).toBeNull();
  expect(screen.queryByText(/次调用异常/)).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getAllByText('失败步骤')).toHaveLength(1);
  expect(screen.getByText('已完成步骤')).toBeTruthy();
  expect(
    screen.getByText('已完成步骤').compareDocumentPosition(screen.getByText('失败步骤')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
});
it('reveals new approvals without forcing open the ordinary history', () => {
  const before = [item('普通步骤', 'succeeded'), item('需要批准', 'running')];
  const view = render(
    <ProcessDisclosure process={processOf(before)} items={before} renderEntry={renderEntry} />
  );
  fireEvent.click(screen.getByRole('button'));
  const after = [before[0]!, item('需要批准', 'running', { approval: { status: 'pending' } })];
  view.rerender(
    <ProcessDisclosure
      process={{ ...processOf(after), attention: true }}
      items={after}
      renderEntry={renderEntry}
    />
  );
  expect(screen.getByText('需要批准')).toBeTruthy();
  expect(screen.queryByText('普通步骤')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('需要批准')).toBeTruthy();
});
it('keeps historical failures folded on a background continuation but reveals descendants needing attention', () => {
  const root = item('委派步骤', 'running');
  const items = [
    item('旧失败', 'failed', { runId: 'old' }),
    root,
    { ...item('子步骤失败', 'failed'), parentItemId: root.itemId }
  ];
  render(
    <ProcessDisclosure
      process={{ ...processOf(items), currentRunId: 'current' }}
      background
      items={items}
      renderEntry={renderEntry}
    />
  );
  expect(screen.queryByText('旧失败')).toBeNull();
  expect(screen.getByText('委派步骤')).toBeTruthy();
});
it('preserves execution failure alongside an observation gap', () => {
  const items = [item('失败原因', 'failed')];
  render(
    <ProcessDisclosure
      process={{ ...processOf(items), outcome: 'failed', observation: 'partial' }}
      items={items}
      renderEntry={renderEntry}
    />
  );
  expect(screen.getByRole('button').textContent).toContain('执行遇到问题 · 已同步部分记录');
  expect(screen.getByText('失败原因')).toBeTruthy();
});
