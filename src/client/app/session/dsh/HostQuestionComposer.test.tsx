import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HostQuestionComposer } from './HostQuestionComposer';
import type { SessionItemView } from '../types';
const question: SessionItemView = {
  itemId: 'persisted-question',
  sessionId: 'session',
  kind: 'question',
  parentItemId: null,
  revision: 1,
  throughCursor: 'cursor',
  audience: 'members',
  payload: { questionId: 'server-question', question: '需要什么？' }
};
beforeEach(() => sessionStorage.clear());
afterEach(cleanup);
it('restores an unfinished DSH draft after a client remount without submitting it', () => {
  const answer = vi.fn();
  const view = render(<HostQuestionComposer questions={[question]} onAnswer={answer} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '保留这份回答' } });
  fireEvent.click(screen.getByRole('button', { name: '收起问题卡片' }));
  expect(screen.queryByRole('textbox')).toBeNull();
  view.unmount();
  render(<HostQuestionComposer questions={[question]} onAnswer={answer} />);
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('保留这份回答');
  expect(answer).not.toHaveBeenCalled();
});
it('respects composition and Shift+Enter, then submits the durable item once', async () => {
  const answer = vi.fn().mockResolvedValue(undefined);
  render(<HostQuestionComposer questions={[question]} onAnswer={answer} />);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '第一行\n第二行' } });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  expect(answer).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '回答' }) as HTMLButtonElement).disabled).toBe(true)
  );
  fireEvent.click(screen.getByRole('button', { name: '回答' }));
  expect(answer).toHaveBeenCalledExactlyOnceWith([{ item: question, answer: '第一行\n第二行' }]);
});
it('keeps the draft and explains a stale host answer without fabricating a receipt', async () => {
  render(
    <HostQuestionComposer
      questions={[question]}
      onAnswer={vi.fn().mockRejectedValue(new Error('stale'))}
    />
  );
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '我的回答' } });
  fireEvent.click(screen.getByRole('button', { name: '回答' }));
  await screen.findByText('这项确认已失效，任务可能已经结束。请刷新会话后继续。');
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('我的回答');
  expect(document.querySelector('[data-question-reply]')).toBeNull();
});
