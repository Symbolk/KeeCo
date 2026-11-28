import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@keeco/shared/i18n';
import { TurnLiveStatus } from './LiveActivity';
import { initialSessionViewState } from './sessionReducer';
import { PendingFirstMessage } from './SessionUserBubble';

afterEach(async () => {
  cleanup();
  await act(() => i18n.changeLanguage('zh-CN'));
});

describe('PendingFirstMessage', () => {
  it('keeps one conversation status and the message visible from creation to acceptance', async () => {
    const view = render(<PendingFirstMessage text="hello?" />);
    const message = screen.getByText('hello?');
    const status = screen.getByRole('status');
    const row = status.parentElement;
    expect(status.textContent).toBe('正在创建会话');
    expect(row?.getAttribute('aria-busy')).toBe('true');
    expect(row?.querySelectorAll('.sess-live-dot')).toHaveLength(1);
    expect(row?.querySelector('.sess-spinner, .loading-logo')).toBeNull();

    await act(() => i18n.changeLanguage('en-US'));
    expect(status.textContent).toBe('Creating conversation');
    await act(() => i18n.changeLanguage('zh-CN'));
    view.rerender(<PendingFirstMessage text="hello?" accepted />);
    expect(screen.getByText('hello?')).toBe(message);
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe('准备开始任务');
    expect(row?.querySelectorAll('.sess-live-dot')).toHaveLength(1);
  });

  it('keeps the accepted message and matches the startup status of the live conversation', () => {
    const pending = render(<PendingFirstMessage text="hello?" accepted />);
    expect(screen.getByText('hello?')).toBeTruthy();
    const pendingRow = pending.container.querySelector('.sess-live');
    const live = render(
      <TurnLiveStatus live={{ kind: 'starting' }} state={initialSessionViewState} items={[]} />
    );
    const liveRow = live.container.querySelector('.sess-live');

    for (const row of [pendingRow, liveRow]) {
      const dot = row?.firstElementChild;
      const notice = dot?.nextElementSibling;
      expect(row?.tagName).toBe('DIV');
      expect(row?.className).toBe('sess-live');
      expect(row?.getAttribute('aria-busy')).toBe('true');
      expect(dot?.className).toBe('sess-live-dot');
      expect(notice?.className).toBe('sess-live-label');
      expect(notice?.getAttribute('role')).toBe('status');
      expect(notice?.textContent).toBe('准备开始任务');
    }
  });
});
