import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CollaborationAvatar } from './collaborationAvatar';
import { collaborationAvatarTone } from './collaborationAvatarTone';

describe('CollaborationAvatar', () => {
  it('uses the same generated tone as the collaboration header', () => {
    const tone = collaborationAvatarTone('collaboration-hello');
    const { container } = render(<CollaborationAvatar seed="collaboration-hello" size={22} />);
    const avatar = container.querySelector<HTMLElement>('.collaboration-avatar');

    expect(avatar).toBeTruthy();
    expect(avatar?.style.getPropertyValue('--collaboration-avatar-color')).toBe(tone.color);
    expect(avatar?.style.getPropertyValue('--collaboration-avatar-background')).toBe(
      tone.background
    );
    expect(avatar?.querySelector('.lucide-users-round')).toBeTruthy();
    expect(avatar?.querySelector('.lucide-message-square')).toBeNull();
  });
});
