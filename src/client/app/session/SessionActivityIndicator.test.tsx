import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  liveSessionActivity,
  SessionActivityProvider,
  SessionActivityIndicator
} from './SessionActivityIndicator';
const list = vi.hoisted(() => vi.fn());
vi.mock('./sessionApi', () => ({ listSessions: list }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  list.mockReset();
});
it('clears settled runs instead of labeling every run object as running', () => {
  expect(liveSessionActivity({ status: 'running' })).toBe('running');
  expect(liveSessionActivity({ status: 'waiting' })).toBe('waiting');
  for (const status of ['succeeded', 'failed', 'cancelled', 'unknown'])
    expect(liveSessionActivity({ status })).toBeNull();
});
it('updates the active row immediately and reconciles background rows from the live roster', async () => {
  vi.useFakeTimers();
  list.mockResolvedValue({ sessions: [{ id: 'background', liveRun: { status: 'running' } }] });
  const children = (
    <>
      <SessionActivityIndicator sessionId="active" />
      <SessionActivityIndicator sessionId="background" />
    </>
  );
  const view = render(
    <SessionActivityProvider active={{ id: 'active', activity: 'waiting' }} enabled>
      {children}
    </SessionActivityProvider>
  );
  await act(async () => {});
  expect(screen.getByRole('img', { name: '等你确认' })).toBeTruthy();
  expect(screen.getByRole('img', { name: '进行中' })).toBeTruthy();
  list.mockResolvedValue({ sessions: [] });
  view.rerender(
    <SessionActivityProvider active={{ id: 'active', activity: null }} enabled>
      {children}
    </SessionActivityProvider>
  );
  expect(screen.queryByRole('img', { name: '等你确认' })).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(screen.queryByRole('img', { name: '进行中' })).toBeNull();
});
