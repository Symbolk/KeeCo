import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EntryRoutingDecision } from '@tlaic/shared/api';
import { useEntryPreparation } from '../hooks/useEntryPreparation';
import { EntryPreparation } from './EntryPreparation';

const route = vi.hoisted(() => vi.fn());
vi.mock('@tlaic/shared/api', () => ({ resolveSuperEntry: route }));
const related: EntryRoutingDecision = {
  target: { kind: 'matter', id: 'project' },
  targetInfo: {
    kind: 'matter',
    id: 'project',
    title: '青禾上线准备',
    summary: '权限隔离与测试尚未完成',
    canContinue: true
  },
  context: [{ kind: 'collaboration', id: 'acceptance' }],
  scene: 'office',
  reason: '你提到的上线评审属于这件事，可以接着已有进展处理。'
};
const request = {
  goal: '青禾上线准备继续推进，帮我整理风险评审材料。',
  modelPreference: 'model',
  requestKey: 'stable-entry'
};
function Harness({ onReady }: { onReady: (decision: EntryRoutingDecision) => void }) {
  const preparation = useEntryPreparation();
  return (
    <>
      <button
        onClick={async () => {
          const decision = await preparation.prepare(request);
          if (decision) onReady(decision);
        }}
      >
        提交需求
      </button>
      <EntryPreparation state={preparation.state} onChoose={preparation.choose} />
    </>
  );
}
beforeEach(() => route.mockReset());
afterEach(cleanup);

it('offers manual context recovery only after routing fails, without admitting a request', () => {
  const select = vi.fn();
  const choose = vi.fn();
  const view = render(
    <EntryPreparation
      state={{ goal: request.goal, phase: 'failed', error: '服务暂不可用' }}
      onChoose={choose}
      onSelectContext={select}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '选择上下文' }));
  expect(select).toHaveBeenCalledTimes(1);
  expect(choose).not.toHaveBeenCalled();
  view.rerender(
    <EntryPreparation
      state={{ goal: request.goal, phase: 'admitting', decision: related }}
      onChoose={choose}
      onSelectContext={select}
    />
  );
  expect(screen.queryByRole('button', { name: '选择上下文' })).toBeNull();
});

it('cancels the actual admission without offering a competing new request', () => {
  const cancel = vi.fn();
  const choose = vi.fn();
  render(
    <EntryPreparation
      state={{ goal: request.goal, phase: 'admitting', decision: related }}
      onChoose={choose}
      onCancelAdmission={cancel}
    />
  );
  expect(screen.getByRole('dialog', { name: '正在接续这件事' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '独立开始' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '取消本次发送' }));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(choose).not.toHaveBeenCalled();
});

it('explains the related work before handing off, preserving the decision references', async () => {
  route.mockResolvedValue(related);
  const ready = vi.fn();
  render(<Harness onReady={ready} />);
  fireEvent.click(screen.getByText('提交需求'));
  expect(await screen.findByText('青禾上线准备')).toBeTruthy();
  expect(screen.getByText(related.reason)).toBeTruthy();
  expect(ready).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '继续这件事' }));
  await waitFor(() => expect(ready).toHaveBeenCalledExactlyOnceWith(related));
});

it('starts independently without carrying the proposed target or external references', async () => {
  route.mockResolvedValue(related);
  const ready = vi.fn();
  render(<Harness onReady={ready} />);
  fireEvent.click(screen.getByText('提交需求'));
  await screen.findByText('青禾上线准备');
  fireEvent.click(screen.getByRole('button', { name: '独立开始' }));
  await waitFor(() =>
    expect(ready).toHaveBeenCalledWith(expect.objectContaining({ context: [], scene: 'general' }))
  );
  expect(ready.mock.calls[0][0].target).toBeUndefined();
});

it.each(['返回修改', '独立开始'] as const)(
  'ignores a late routing result after choosing %s',
  async (choice) => {
    let resolve!: (value: EntryRoutingDecision) => void;
    route.mockReturnValue(
      new Promise<EntryRoutingDecision>((done) => {
        resolve = done;
      })
    );
    const ready = vi.fn();
    render(<Harness onReady={ready} />);
    fireEvent.click(screen.getByText('提交需求'));
    fireEvent.click(await screen.findByRole('button', { name: choice }));
    await act(async () => {
      resolve(related);
    });
    expect((route.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    expect(ready).toHaveBeenCalledTimes(choice === '独立开始' ? 1 : 0);
    expect(ready.mock.calls[0]?.[0].target).toBeUndefined();
  }
);

it('retries routing with the same identity after a recoverable failure', async () => {
  route
    .mockRejectedValueOnce(new Error('服务暂不可用'))
    .mockResolvedValueOnce({ context: [], scene: 'general', reason: '新的需求' });
  const ready = vi.fn();
  render(<Harness onReady={ready} />);
  fireEvent.click(screen.getByText('提交需求'));
  await screen.findByText('服务暂不可用');
  expect(ready).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新识别' }));
  await waitFor(() => expect(ready).toHaveBeenCalledTimes(1));
  expect(route.mock.calls[0][0]).toEqual(route.mock.calls[1][0]);
});

it('does not hand off a result after leaving the entry page', async () => {
  let resolve!: (value: EntryRoutingDecision) => void;
  route.mockReturnValue(
    new Promise<EntryRoutingDecision>((done) => {
      resolve = done;
    })
  );
  const ready = vi.fn();
  const view = render(<Harness onReady={ready} />);
  fireEvent.click(screen.getByText('提交需求'));
  view.unmount();
  await act(async () => {
    resolve(related);
  });
  expect(ready).not.toHaveBeenCalled();
  expect((route.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
});
