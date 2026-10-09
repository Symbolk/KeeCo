import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TurnLiveStatus,
  TurnTokenUsage,
  elapsedLabel,
  liveLabel,
  turnRuntimeInfo
} from './LiveActivity';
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
  it('shows only the process state without call details', () => {
    expect(liveLabel({ kind: 'thinking' })).toEqual({ label: '正在思考' });
    expect(liveLabel({ kind: 'reply', itemId: 'm' })).toEqual({ label: '正在回复' });
    const running = call({
      tool: 'web.search',
      status: 'running',
      receipt: { parameters: { query: '上海' } }
    });
    expect(liveLabel({ kind: 'call', item: running })).toEqual({ label: '正在执行' });
    expect(liveLabel({ kind: 'approval', item: call({ tool: 'files.write' }) }).label).toBe(
      '等待确认'
    );
  });
  it('keeps draft filenames and content out of the status line', () => {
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
    render(<TurnLiveStatus live={{ kind: 'draft', itemId: 'd' }} state={state} items={[]} />);
    expect(screen.getByRole('status').textContent).toBe('正在准备');
    expect(document.body.textContent).not.toContain('行程.html');
    expect(screen.getByLabelText('输入 — tokens')).toBeTruthy();
    expect(screen.getByLabelText('输出 — tokens')).toBeTruthy();
  });
  it('shows the actual model and sums only model receipts from this turn', () => {
    const receipt = (
      runId: string,
      modelName: string,
      promptTokens: number,
      completionTokens: number
    ) =>
      call({
        runId,
        kind: 'model',
        modelName,
        tool: 'provider-route',
        detail: JSON.stringify({
          usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens }
        })
      });
    render(
      <TurnLiveStatus
        live={{ kind: 'thinking' }}
        state={initialSessionViewState}
        runIds={['current']}
        items={[
          receipt('previous', 'old-model', 9000, 1000),
          receipt('current', 'DeepSeek-V3', 1000, 100),
          receipt('current', 'DeepSeek-V3', 234, 134),
          call({
            runId: 'current',
            kind: 'tool',
            receipt: { usage: { promptTokens: 500, completionTokens: 500 } }
          })
        ]}
      />
    );
    expect(screen.getByText('DeepSeek-V3')).toBeTruthy();
    expect(screen.getByLabelText('输入 1,234 tokens').textContent).toBe('↑ 1,234');
    expect(screen.getByLabelText('输出 234 tokens').textContent).toBe('↓ 234');
    expect(document.body.textContent).not.toContain('provider-route');
    expect(document.body.textContent).not.toContain('old-model');
  });
  it('keeps missing usage unknown and preserves reported zeroes', () => {
    const receipt = (usage: unknown) => call({ runId: 'r', kind: 'model', receipt: { usage } });
    expect(turnRuntimeInfo([receipt({ totalTokens: 100 })], ['r'])).toMatchObject({
      inputTokens: undefined,
      outputTokens: undefined
    });
    expect(
      turnRuntimeInfo(
        [
          receipt({ promptTokens: 0, completionTokens: 0 }),
          receipt({ promptTokens: -1, completionTokens: Number.NaN }),
          receipt({ promptTokens: 120, completionTokens: Infinity })
        ],
        ['r']
      )
    ).toMatchObject({ inputTokens: 120, outputTokens: 0 });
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
  it('weights cache hits by input tokens across this turn and ignores other calls', () => {
    const receipt = (runId: string, promptTokens: number, cacheReadTokens: number) =>
      call({ runId, kind: 'model', receipt: { usage: { promptTokens, cacheReadTokens } } });
    const info = turnRuntimeInfo(
      [
        receipt('r', 1000, 900),
        receipt('r', 3000, 300),
        receipt('previous', 9000, 9000),
        call({
          runId: 'r',
          kind: 'tool',
          receipt: { usage: { promptTokens: 1000, cacheReadTokens: 1000 } }
        })
      ],
      ['r']
    );
    render(<TurnTokenUsage {...info} />);
    const rate = screen.getByLabelText('缓存命中率 30%');
    expect(rate.previousSibling?.textContent).toBe('tokens');
    expect(rate.title).toContain('缓存读取 1,200 / 输入 4,000 tokens');
  });
  it.each([undefined, -1, NaN, Infinity, 1001])(
    'keeps incomplete or invalid cache usage unknown (%s)',
    (cached) => {
      const receipt = (usage: unknown) => call({ runId: 'r', kind: 'model', receipt: { usage } });
      const info = turnRuntimeInfo(
        [
          receipt({ promptTokens: 1000, cacheReadTokens: 500 }),
          receipt({ promptTokens: 1000, cacheReadTokens: cached })
        ],
        ['r']
      );
      render(<TurnTokenUsage {...info} />);
      expect(screen.getByLabelText('缓存命中率 —')).toBeTruthy();
    }
  );
  it('distinguishes a reported miss from unknown or empty input and formats fractional rates', () => {
    const view = render(<TurnTokenUsage inputTokens={1000} cacheReadTokens={0} />);
    expect(screen.getByLabelText('缓存命中率 0%')).toBeTruthy();
    view.rerender(<TurnTokenUsage inputTokens={0} cacheReadTokens={0} />);
    expect(screen.getByLabelText('缓存命中率 —')).toBeTruthy();
    view.rerender(<TurnTokenUsage inputTokens={3} cacheReadTokens={1} />);
    expect(screen.getByLabelText('缓存命中率 33.3%')).toBeTruthy();
    view.rerender(<TurnTokenUsage inputTokens={1000} cacheReadTokens={1000} />);
    expect(screen.getByLabelText('缓存命中率 100%')).toBeTruthy();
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
