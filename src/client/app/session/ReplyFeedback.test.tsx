import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReplyFeedback from './ReplyFeedback';
const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
const measured = vi.hoisted(() => vi.fn());
vi.mock('../../shared/telemetry/product', () => ({
  productMeasurements: { taskProblemReported: measured }
}));
vi.mock('./sessionApi', () => ({ getReplyFeedback: api.get, saveReplyFeedback: api.save }));
beforeEach(() => {
  api.get.mockResolvedValue({ feedback: null });
  api.save.mockImplementation(async (_session, _item, input) => ({
    feedback: { ...input, id: 'saved', updatedAt: 'now' }
  }));
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
async function open(rating = '点赞') {
  fireEvent.click(screen.getByRole('button', { name: rating }));
  await waitFor(() => expect(screen.queryByText('正在读取反馈…')).toBeNull());
}
describe('reply feedback', () => {
  it('selects multiple positive reasons, submits details and restores the saved draft', async () => {
    render(<ReplyFeedback sessionId="s1" itemId="reply1" completedRunId="completed" />);
    await open();
    expect((screen.getByRole('button', { name: '提交' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '解决了我的问题' }));
    fireEvent.click(screen.getByRole('button', { name: '快速高效' }));
    fireEvent.change(screen.getByRole('textbox', { name: '反馈详情（选填）' }), {
      target: { value: ' 谢谢 ' }
    });
    fireEvent.click(screen.getByRole('button', { name: '提交' }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith('s1', 'reply1', {
        rating: 'up',
        reasons: ['解决了我的问题', '快速高效'],
        details: '谢谢'
      })
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '点赞' }).getAttribute('aria-pressed')).toBe('true')
    );
    expect(screen.getByRole('button', { name: '点踩' }).getAttribute('aria-pressed')).toBe('false');
    expect(measured).not.toHaveBeenCalled();
    api.get.mockResolvedValue({
      feedback: { rating: 'up', reasons: ['快速高效'], details: '已保存' }
    });
    await open();
    expect(screen.getByRole('button', { name: '快速高效' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('已保存');
  });
  it('keeps negative feedback on failure and prevents duplicate submissions', async () => {
    api.save.mockRejectedValueOnce(new Error('offline'));
    render(<ReplyFeedback sessionId="s1" itemId="reply1" completedRunId="completed" />);
    await open('点踩');
    expect(screen.queryByRole('button', { name: '解决了我的问题' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '代码/输出有误' }));
    fireEvent.click(screen.getByRole('button', { name: '提交' }));
    await screen.findByRole('alert');
    expect(measured).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '提交' }).classList.contains('ant-btn-loading')
      ).toBe(false)
    );
    expect(screen.getByRole('button', { name: '代码/输出有误' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    let resolve!: (value: unknown) => void;
    api.save.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    );
    fireEvent.click(screen.getByRole('button', { name: '提交' }));
    fireEvent.click(screen.getByRole('button', { name: /提交/ }));
    expect(api.save).toHaveBeenCalledTimes(2);
    resolve({ feedback: { rating: 'down', reasons: ['代码/输出有误'], details: '' } });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '点踩' }).getAttribute('aria-pressed')).toBe('true')
    );
    expect(screen.getByRole('button', { name: '点赞' }).getAttribute('aria-pressed')).toBe('false');
    expect(measured).toHaveBeenCalledExactlyOnceWith('completed');
  });
  it('does not submit on cancel, and blocks overwriting feedback when reading fails', async () => {
    api.get.mockRejectedValueOnce(new Error('offline'));
    render(<ReplyFeedback sessionId="s1" itemId="reply1" />);
    await open();
    await screen.findByRole('alert');
    expect((screen.getByRole('button', { name: '提交' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(api.save).not.toHaveBeenCalled();
  });
});
