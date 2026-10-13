import { beforeEach, expect, it, vi } from 'vitest';
import { loadSessionCapabilities } from './sessionDraft';
import { submitSessionOneShot } from './handoff';
import { sendSessionInput } from './submission';
vi.mock('./submission', () => ({
  AcceptedSessionSubmissionError: class extends Error {},
  presentSessionSubmissionError: (error: Error) => error.message,
  sendSessionInput: vi.fn()
}));
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });
it('carries an explicit homepage model into the next turn without changing the account default', async () => {
  vi.mocked(sendSessionInput).mockResolvedValue({ sessionId: 'session-one' } as never);
  await submitSessionOneShot('hello', { userId: 'user-one', modelId: 'selected-model', executionOptions: { thinkingEffort: 'high' } });
  expect(loadSessionCapabilities('user-one','session:session-one')).toMatchObject({ modelId:'selected-model', executionOptions:{thinkingEffort:'high'} });
  expect(loadSessionCapabilities('user-two','session:session-one').modelId).toBe('auto');
});
it('preserves follow-default as intent instead of pinning the displayed effective model', async () => {
  vi.mocked(sendSessionInput).mockResolvedValue({ sessionId: 'session-two' } as never);
  await submitSessionOneShot('hello', {userId:'user-one'});
  expect(vi.mocked(sendSessionInput).mock.calls[0]![1]).not.toHaveProperty('modelId');
  expect(loadSessionCapabilities('user-one','session:session-two').modelId).toBe('auto');
});
it('does not overwrite an existing session override on an idempotent handoff', async () => {
  vi.mocked(sendSessionInput).mockResolvedValue({ sessionId: 'session-one' } as never);
  await submitSessionOneShot('hello',{userId:'user-one',modelId:'first'});
  await submitSessionOneShot('hello',{userId:'user-one',modelId:'second'});
  expect(loadSessionCapabilities('user-one','session:session-one').modelId).toBe('first');
});
