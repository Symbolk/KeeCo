import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TurnLiveStatus, elapsedLabel, liveLabel } from './LiveActivity';
import { initialSessionViewState, type SessionViewState } from './sessionReducer';
import type { SessionItemView } from './types';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const call = (payload: unknown): SessionItemView => ({
  itemId: 'c',
  sessionId: 's',
  kind: 'call',
  parentItemId: null,
  revision: 1,
  throughCursor: 'c',
  audience: 'members',
  payload
});

describe('live status', () => {
  it('formats elapsed time compactly', () => {
    expect(elapsedLabel(-5)).toBe('0 秒');
    expect(elapsedLabel(42_900)).toBe('42 秒');
    expect(elapsedLabel(65_000)).toBe('1 分 05 秒');
    expect(elapsedLabel(3_725_000)).toBe('1 小时 02 分');
  });
  it('says what is happening now, with the call target as detail', () => {
    const state = initialSessionViewState;
    expect(liveLabel({ kind: 'thinking' }, state, [])).toEqual({ label: '正在思考' });
    expect(liveLabel({ kind: 'reply', itemId: 'm' }, state, [])).toEqual({ label: '正在回复' });
    const running = call({
      tool: 'web.search',
      status: 'running',
      receipt: { parameters: { query: '上海' } }
    });
    const search = liveLabel({ kind: 'call', item: running }, state, []);
    expect(search.label).toMatch(/^正在/);
    expect(search.detail).toContain('上海');
    expect(
      liveLabel({ kind: 'approval', item: call({ tool: 'files.write' }) }, state, []).label
    ).toBe('等待你的确认');
  });
  it('describes a file being written with its name and size', () => {
    const state: SessionViewState = {
      ...initialSessionViewState,
      previews: {
        d: {
          runId: 'r',
          attemptId: 'a',
          streamEpoch: 'e',
          chunks: { 0: '{"title":"行程.html","content":"<h1>' },
          chunkKinds: { 0: 'tool' },
          tool: { name: 'session.office' }
        }
      }
    };
    expect(liveLabel({ kind: 'draft', itemId: 'd' }, state, [])).toEqual({
      label: '正在写入',
      detail: '行程.html · 4 B'
    });
  });
  it('counts up from when the user asked', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-04T00:00:10Z'));
    render(
      <TurnLiveStatus
        live={{ kind: 'thinking' }}
        startedAt={Date.parse('2026-10-04T00:00:00Z')}
        state={initialSessionViewState}
        items={[]}
      />
    );
    expect(screen.getByRole('status').textContent).toBe('正在思考');
    expect(document.querySelector('.sess-live-elapsed')?.textContent).toBe('10 秒');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(document.querySelector('.sess-live-elapsed')?.textContent).toBe('12 秒');
  });
  it('stops claiming to reply once the reply text has stopped growing', () => {
    vi.useFakeTimers();
    const withText = (text: string): SessionViewState => ({
      ...initialSessionViewState,
      previews: { m: { runId: 'r', attemptId: 'a', streamEpoch: 'e', chunks: { 0: text } } }
    });
    const live = { kind: 'reply' as const, itemId: 'm' };
    const { rerender } = render(
      <TurnLiveStatus live={live} state={withText('好的，')} items={[]} />
    );
    expect(screen.getByRole('status').textContent).toBe('正在回复');
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    rerender(<TurnLiveStatus live={live} state={withText('好的，我来写入：')} items={[]} />);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByRole('status').textContent).toBe('正在回复');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('status').textContent).toBe('正在准备下一步');
  });
});
