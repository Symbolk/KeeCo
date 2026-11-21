import { afterEach, expect, it, vi } from 'vitest';
import {
  queueAgendaRecording,
  takeAgendaRecording
} from '../../../../packages/plugins/src/modules/meeting-agenda/client/recording-request';
afterEach(() => vi.useRealTimers());
it('scopes one-shot recording intent to its account and session and expires abandoned audio', () => {
  vi.useFakeTimers();
  const dispose = vi.fn();
  const request = {
    eventId: 'event',
    audioSource: 'system-and-microphone' as const,
    audio: { dispose } as never,
    externalOpened: false
  };
  queueAgendaRecording('owner', 'session', request);
  expect(takeAgendaRecording('other', 'session')).toBeUndefined();
  expect(takeAgendaRecording('owner', 'other')).toBeUndefined();
  expect(takeAgendaRecording('owner', 'session')).toBe(request);
  expect(takeAgendaRecording('owner', 'session')).toBeUndefined();
  vi.advanceTimersByTime(30_000);
  expect(dispose).not.toHaveBeenCalled();
  queueAgendaRecording('owner', 'session', request);
  vi.advanceTimersByTime(30_000);
  expect(dispose).toHaveBeenCalledOnce();
  expect(takeAgendaRecording('owner', 'session')).toBeUndefined();
});
