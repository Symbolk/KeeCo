import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLLABORATION_AVATAR_TONE,
  collaborationAvatarTone
} from './collaborationAvatarTone';

describe('collaborationAvatarTone', () => {
  it('keeps the original amber pair when no collaboration seed is available', () => {
    expect(collaborationAvatarTone()).toEqual(DEFAULT_COLLABORATION_AVATAR_TONE);
    expect(collaborationAvatarTone('   ')).toEqual(DEFAULT_COLLABORATION_AVATAR_TONE);
  });

  it('generates a stable pair from the same collaboration id', () => {
    const first = collaborationAvatarTone('collaboration-hello');
    const second = collaborationAvatarTone('collaboration-hello');

    expect(first).toEqual(second);
    expect(first.color).toMatch(/^hsl\(\d+ \d+% \d+%\)$/);
    expect(first.background).toMatch(/^hsl\(\d+ \d+% \d+%\)$/);
    expect(first).not.toEqual(DEFAULT_COLLABORATION_AVATAR_TONE);
  });

  it('can assign different collaborations different generated colors', () => {
    expect(collaborationAvatarTone('collaboration-hello')).not.toEqual(
      collaborationAvatarTone('collaboration-weekly-report')
    );
  });
});
