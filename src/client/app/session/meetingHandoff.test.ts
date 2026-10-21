import { beforeEach, expect, it, vi } from 'vitest';
import { submitSessionOneShot } from './handoff';
import { sendSessionInput } from './submission';

vi.mock('./submission', () => ({
  AcceptedSessionSubmissionError: class extends Error {},
  presentSessionSubmissionError: (error: Error) => error.message,
  sendSessionInput: vi.fn()
}));
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

it('submits restored meeting attachment IDs once through normal session admission', async () => {
  vi.mocked(sendSessionInput).mockResolvedValue({ sessionId: 'server-session' } as never);
  await submitSessionOneShot('会议转写', {
    userId: 'account',
    attachmentVersionIds: ['server-audio', 'server-transcript', 'server-audio']
  });
  expect(sendSessionInput).toHaveBeenCalledWith(
    'account:new',
    expect.objectContaining({
      attachmentVersionIds: ['server-audio', 'server-transcript'],
      text: '会议转写'
    })
  );
});
