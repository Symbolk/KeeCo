import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SessionTimeline from './SessionTimeline';
import { initialSessionViewState, sessionViewReducer } from './sessionReducer';
import { listSessionHighlights } from '../../shared/api/highlights';
import type { SessionDetail, SessionItemView } from './types';

vi.mock('../../shared/api/highlights', () => ({ listSessionHighlights: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
const item = (id: string, kind: SessionItemView['kind'], text: string): SessionItemView => ({
  itemId: id,
  sessionId: 'session',
  kind,
  payload: { text },
  parentItemId: null,
  revision: 1,
  throughCursor: 'cur',
  audience: 'members'
});
const messages = [
  item('one', 'user_message', '第一次提问'),
  item('answer', 'agent_message', '第一轮回复'),
  item('two', 'user_message', '第二次提问')
];
const detail: SessionDetail = {
  session: {
    id: 'session',
    title: '测试',
    lifecycle: 'open',
    revision: 1,
    controlRevision: 0,
    policyRevision: 1,
    stopEpoch: 0,
    mainRunId: null,
    createdAt: '',
    updatedAt: ''
  },
  role: 'owner',
  liveRun: null,
  inputs: [],
  eventHead: 3
};
const state = sessionViewReducer(initialSessionViewState, {
  type: 'detailLoaded',
  detail,
  items: messages
});
const props = { state, draft: false, onSurfaceApplied: vi.fn() };
describe('conversation navigation', () => {
  it('previews question and answer, supports focus/Escape, and jumps without resuming bottom-follow', () => {
    const view = render(<SessionTimeline {...props} />);
    const nav = screen.getByRole('navigation', { name: '对话导航' });
    const first = within(nav).getByRole('button', { name: '第 1 轮：第一次提问' });
    fireEvent.mouseEnter(first);
    expect(within(nav).getByText('第一轮回复')).toBeTruthy();
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(within(nav).queryByText('第一轮回复')).toBeNull();
    fireEvent.focus(first);
    expect(within(nav).getByText('第一轮回复')).toBeTruthy();
    const scroll = screen.getByLabelText('会话时间线');
    Object.defineProperties(scroll, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 400 }
    });
    scroll.scrollTop = 1000;
    vi.spyOn(scroll, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect);
    const round = view.container.querySelector('[data-timeline-anchor="one"]')!;
    vi.spyOn(round, 'getBoundingClientRect').mockReturnValue({ top: -500 } as DOMRect);
    fireEvent.click(first);
    expect(scroll.scrollTop).toBe(384);
    expect(scroll.hasAttribute('data-following')).toBe(false);
    fireEvent.scroll(scroll);
    expect(scroll.hasAttribute('data-following')).toBe(false);
  });

  it('does not load or offer conversation favorites', () => {
    render(<SessionTimeline {...props} />);
    const nav = screen.getByRole('navigation', { name: '对话导航' });
    fireEvent.focus(within(nav).getByRole('button', { name: '第 1 轮：第一次提问' }));
    expect(screen.queryByRole('button', { name: '添加到收藏夹' })).toBeNull();
    expect(listSessionHighlights).not.toHaveBeenCalled();
  });

  it('includes inherited history, exposes older-history loading, and has no mark action for inherited messages', () => {
    const load = vi.fn(async () => {});
    render(
      <SessionTimeline
        {...props}
        inheritedMessages={[
          { index: 0, role: 'input', text: '分支前的问题' },
          { index: 1, role: 'agent', text: '分支前的答案' }
        ]}
        hasOlder
        onLoadOlder={load}
      />
    );
    const nav = screen.getByRole('navigation', { name: '对话导航' });
    fireEvent.focus(within(nav).getByRole('button', { name: '第 1 轮：分支前的问题' }));
    expect(within(nav).getByText('分支前的答案')).toBeTruthy();
    expect(within(nav).queryByRole('button', { name: '添加到收藏夹' })).toBeNull();
    fireEvent.click(within(nav).getByRole('button', { name: '加载更早的对话' }));
    expect(load).toHaveBeenCalledOnce();
  });

  it('does not retain previews when switching sessions or show navigation in drafts', () => {
    const view = render(<SessionTimeline {...props} sessionKey="a" />);
    fireEvent.focus(screen.getByRole('button', { name: '第 1 轮：第一次提问' }));
    view.rerender(<SessionTimeline {...props} sessionKey="b" />);
    expect(screen.queryByRole('button', { name: '跳转到这轮对话' })).toBeNull();
    view.rerender(<SessionTimeline {...props} draft />);
    expect(screen.queryByRole('navigation', { name: '对话导航' })).toBeNull();
  });
});
