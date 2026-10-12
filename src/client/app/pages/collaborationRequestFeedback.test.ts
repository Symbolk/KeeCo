import { describe, expect, it } from 'vitest';
import { ApiError } from '@keeco/shared/api';
import { collaborationRequestFeedback } from './collaborationRequestFeedback';

describe('collaboration request feedback', () => {
  it.each([
    new Error('socket closed'),
    new ApiError(0, 'network failed'),
    new ApiError(504, 'command timeout', { code: 'collaboration_runtime_timeout' }),
    new ApiError(502, 'missing snapshot'),
    undefined
  ])('does not infer execution or delivery failure from missing receipts: %s', (error) => {
    expect(collaborationRequestFeedback(error, '结果尚未确认')).toBe('结果尚未确认');
  });

  it.each(['message', 'error'])('preserves the server reason from %s', (field) => {
    const error = new ApiError(409, 'fallback', { [field]: '版本已改变，请重新读取' });
    expect(collaborationRequestFeedback(error, '结果尚未确认')).toBe('版本已改变，请重新读取');
  });
});
