import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import InputQueue from './InputQueue';
import type { SessionInputView } from './types';
const input: SessionInputView = {
  id: 'q',
  inputSeq: 2,
  kind: 'queue',
  status: 'queued',
  text: '十点出发',
  targetRunId: null,
  claim: null,
  blockedReason: null,
  createdAt: '',
  attachmentVersionIds: ['file']
};
afterEach(cleanup);
it('keeps pause and resume available while no run exists and preserves queue editing', async () => {
  const pause = vi.fn().mockResolvedValue(undefined);
  const resume = vi.fn().mockResolvedValue(undefined);
  const props = {
    queued: [input],
    onEdit: vi.fn(),
    onWithdraw: vi.fn(),
    onPause: pause,
    onResume: resume
  };
  const view = render(<InputQueue {...props} />);
  expect(screen.getByText('等待开始，可继续输入')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '停止并暂停队列' }));
  await waitFor(() => expect(pause).toHaveBeenCalledTimes(1));
  view.rerender(<InputQueue {...props} paused />);
  expect(screen.getByText('发送消息或继续后依次处理')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '继续处理' }));
  await waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: '编辑排队消息 2' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(input.text);
});
it('shows content, saves edits in place, and deletes the selected queued input', async () => {
  const edit = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn().mockResolvedValue(undefined);
  const view = render(<InputQueue queued={[input]} onEdit={edit} onWithdraw={remove} />);
  expect(screen.getByText('十点出发')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '编辑排队消息 2' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: ' 十一点出发 ' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(edit).toHaveBeenCalledWith('q', '十一点出发'));
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  view.rerender(
    <InputQueue queued={[{ ...input, text: '十一点出发' }]} onEdit={edit} onWithdraw={remove} />
  );
  fireEvent.click(screen.getByRole('button', { name: '删除排队消息 2' }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /取\s*消/ }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '删除排队消息 2' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /确\s*认/ }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith('q'));
});
it('retains an edit when the server rejects it because execution already claimed it', async () => {
  render(
    <InputQueue
      queued={[input]}
      onEdit={vi.fn().mockRejectedValue(new Error('not_queued'))}
      onWithdraw={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '编辑排队消息 2' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '保留修改' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByRole('alert');
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('保留修改');
});

it('shows unclaimed accepted input and lets only its remote submitter withdraw it', () => {
  render(
    <InputQueue
      queued={[{ ...input, status: 'accepted', remoteWithdrawAllowed: true }]}
      readOnly
      onEdit={vi.fn()}
      onWithdraw={vi.fn()}
    />
  );
  expect(screen.queryByRole('button', { name: '编辑排队消息 2' })).toBeNull();
  expect(screen.getByRole('button', { name: '删除排队消息 2' })).toBeTruthy();
});
it('restores a rejected input including attachments for explicit retry', () => {
  const retry = vi.fn();
  const failed = {
    ...input,
    status: 'rejected' as const,
    blockedReason: 'delivery_attempt_5:delivery_unavailable'
  };
  render(
    <InputQueue
      queued={[]}
      rejected={[failed]}
      onRetry={retry}
      onEdit={vi.fn()}
      onWithdraw={vi.fn()}
    />
  );
  expect(screen.getByText('多次投递未完成，请重试。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '编辑后重试' }));
  expect(retry).toHaveBeenCalledWith(failed);
});

it('does not show an internal answer as a queued message and retains paused recovery', async () => {
  const resume = vi.fn().mockResolvedValue(undefined);
  const props = {
    queued: [],
    continuationPending: true,
    onResume: resume,
    onEdit: vi.fn(),
    onWithdraw: vi.fn()
  };
  const view = render(<InputQueue {...props} />);
  expect(screen.queryByRole('region', { name: '消息队列' })).toBeNull();
  view.rerender(<InputQueue {...props} paused />);
  expect(screen.getByText('已暂停')).toBeTruthy();
  expect(screen.queryByRole('listitem')).toBeNull();
  expect(screen.queryByRole('button', { name: /编辑排队消息|删除排队消息/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '继续处理' }));
  await waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
  view.rerender(<InputQueue {...props} />);
  expect(screen.queryByRole('region', { name: '消息队列' })).toBeNull();
  view.rerender(<InputQueue {...props} queued={[input]} />);
  expect(screen.getByRole('button', { name: '编辑排队消息 2' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '删除排队消息 2' })).toBeTruthy();
  expect(screen.getByText('排队中 · 1')).toBeTruthy();
});

it('shows durable delivery backoff in the queue before a run exists', () => {
  const props = { onEdit: vi.fn(), onWithdraw: vi.fn() };
  const view = render(
    <InputQueue
      {...props}
      queued={[{ ...input, blockedReason: 'delivery_attempt_6:delivery_unavailable' }]}
    />
  );
  expect(screen.getByRole('status').textContent).toBe('服务暂时不可用，消息已保留，正在等待重试。');
  expect(screen.queryByText('多次投递未完成，请重试。')).toBeNull();
  view.rerender(<InputQueue {...props} queued={[]} />);
  expect(screen.queryByRole('status')).toBeNull();
});
