import { describe, expect, it } from 'vitest';
import { sessionSubmissionRequestSchema } from '@keeco/contracts/session-inputs';
import { sessionControlRequestSchema } from '@keeco/contracts/session';

const text = '完整输入'.repeat(100_000);
describe('session input length belongs to the model provider', () => {
  it.each([{ text }, { content: { text } }, { content: [{ type: 'text', text }] }])(
    'preserves long input through every submission shape',
    (input) => {
      const parsed = sessionSubmissionRequestSchema.parse({
        submissionToken: 'submission-token-for-test',
        kind: 'advance',
        ...input
      });
      expect(parsed).toMatchObject(input);
    }
  );
  it('preserves long edited queued messages', () => {
    expect(
      sessionControlRequestSchema.parse({
        action: 'edit_queued',
        inputId: 'input',
        text,
        controlToken: 'control-token-for-test',
        expectedControlRevision: 0
      }).text
    ).toBe(text);
  });
});
