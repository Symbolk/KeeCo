import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  publishCompanionMeetings,
  useCompanionMeetings,
  companionMeetingLabel,
  type CompanionMeetingActivity
} from './meetingActivity';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('hands the live observation to Koala and isolates actor changes without duplicating the meeting', () => {
  let state: CompanionMeetingActivity['state'] = 'recording';
  const publisher = publishCompanionMeetings('account-a', () => [
    { sessionId: 'session', captureId: 'capture', state }
  ]);
  try {
    const { result, rerender } = renderHook(({ actor }) => useCompanionMeetings(actor, true), {
      initialProps: { actor: 'account-a' }
    });
    expect(result.current).toMatchObject([
      { sessionId: 'session', captureId: 'capture', state: 'recording', stale: false }
    ]);
    act(() => {
      state = 'interrupted';
      publisher.update();
    });
    expect(companionMeetingLabel(result.current[0]!)).toBe('会议录音已中断');
    rerender({ actor: 'account-b' });
    act(() => publisher.update());
    expect(result.current).toEqual([]);
  } finally {
    publisher.close();
  }
});

it('marks missing heartbeats uncertain and ignores a stopped receipt from an older capture', () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useCompanionMeetings('account', true));
  const send = (captureId: string, state: CompanionMeetingActivity['state']) =>
    window.dispatchEvent(
      new CustomEvent('keeco:companion-meeting:account', {
        detail: {
          type: 'activity',
          meetings: [{ sessionId: 'session', captureId, state, observedAt: Date.now() }]
        }
      })
    );
  act(() => {
    send('first', 'recording');
    send('second', 'recording');
    send('first', 'stopped');
  });
  expect(result.current[0]?.captureId).toBe('second');
  act(() => vi.advanceTimersByTime(16000));
  expect(companionMeetingLabel(result.current[0]!)).toBe('会议录音状态待确认');
  act(() => send('second', 'stopped'));
  expect(result.current).toEqual([]);
});
