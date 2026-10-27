import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import ProcessDisclosure from './ProcessDisclosure';
import type { ProcessEntry } from './timelinePresentation';
afterEach(cleanup);
const process: ProcessEntry = {
  kind: 'process',
  key: 'c1',
  entries: [],
  settled: false,
  running: true,
  attention: false
};
it('automatically folds at settlement, and respects subsequent manual expansion', () => {
  const { rerender } = render(<ProcessDisclosure process={process}>进度说明</ProcessDisclosure>);
  expect(screen.getByText('进度说明')).toBeTruthy();
  const done = { ...process, settled: true, running: false, duration: '12 秒' };
  rerender(<ProcessDisclosure process={done}>进度说明</ProcessDisclosure>);
  expect(screen.queryByText('进度说明')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /用时 12 秒/ }));
  expect(screen.getByText('进度说明')).toBeTruthy();
  rerender(
    <ProcessDisclosure process={{ ...done, duration: '13 秒' }}>进度说明</ProcessDisclosure>
  );
  expect(screen.getByText('进度说明')).toBeTruthy();
});
it('keeps the running header quiet; the live state belongs at the bottom of the turn', () => {
  const { container } = render(<ProcessDisclosure process={process}>步骤</ProcessDisclosure>);
  expect(screen.getByRole('button').textContent).toBe('处理过程');
  expect(container.querySelector('.sess-spinner')).toBeNull();
  expect(screen.getByText('步骤')).toBeTruthy();
});
it('retains failure visibility when a turn finishes successfully and folds', () => {
  render(
    <ProcessDisclosure
      process={{
        ...process,
        settled: true,
        running: false,
        outcome: 'succeeded',
        duration: '12 秒',
        entries: [
          {
            kind: 'item',
            item: {
              itemId: 'call-failed',
              sessionId: 'session',
              kind: 'call',
              parentItemId: null,
              revision: 1,
              throughCursor: '1',
              audience: 'members',
              payload: { tool: 'project.files.read', status: 'failed' }
            }
          }
        ]
      }}
    >
      原始失败记录
    </ProcessDisclosure>
  );
  expect(screen.getByRole('button', { name: /用时 12 秒.*1 次调用异常/ })).toBeTruthy();
  expect(screen.queryByText('原始失败记录')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('原始失败记录')).toBeTruthy();
});
it('reveals approval when it arrives even after a user has folded the process', () => {
  const { rerender } = render(<ProcessDisclosure process={process}>批准操作</ProcessDisclosure>);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.queryByText('批准操作')).toBeNull();
  rerender(
    <ProcessDisclosure process={{ ...process, attention: true }}>批准操作</ProcessDisclosure>
  );
  expect(screen.getByText('批准操作')).toBeTruthy();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('批准操作')).toBeTruthy();
});

it('keeps background work folded across updates but reveals a new failure and approval', () => {
  const view = render(
    <ProcessDisclosure process={process} defaultCollapsed>
      真实过程
    </ProcessDisclosure>
  );
  expect(screen.queryByText('真实过程')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('真实过程')).toBeTruthy();
  view.rerender(
    <ProcessDisclosure process={{ ...process }} defaultCollapsed>
      更新过程
    </ProcessDisclosure>
  );
  expect(screen.getByText('更新过程')).toBeTruthy();
  fireEvent.click(screen.getByRole('button'));
  const failed: ProcessEntry = {
    ...process,
    entries: [
      {
        kind: 'item',
        item: {
          itemId: 'failed',
          sessionId: 's',
          kind: 'call',
          parentItemId: null,
          revision: 1,
          throughCursor: '1',
          audience: 'members',
          payload: { tool: 'session.meeting.update', status: 'failed' }
        }
      }
    ]
  };
  view.rerender(
    <ProcessDisclosure process={failed} defaultCollapsed>
      保存失败
    </ProcessDisclosure>
  );
  expect(screen.getByText('保存失败')).toBeTruthy();
  fireEvent.click(screen.getByRole('button'));
  view.rerender(
    <ProcessDisclosure process={{ ...failed, attention: true }} defaultCollapsed>
      需要授权
    </ProcessDisclosure>
  );
  expect(screen.getByText('需要授权')).toBeTruthy();
});
