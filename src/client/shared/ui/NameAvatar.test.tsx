import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NameAvatar, formatNameAvatarText } from './NameAvatar';

describe('formatNameAvatarText', () => {
  it('uses the last two characters for Chinese names longer than two characters', () => {
    expect(formatNameAvatarText('张小明')).toBe('小明');
  });

  it('uses the last character for two-character Chinese names', () => {
    expect(formatNameAvatarText('周鹏')).toBe('鹏');
  });

  it('uses the first two compact uppercase characters for non-Chinese names', () => {
    expect(formatNameAvatarText('zhou peng')).toBe('ZH');
  });

  it('falls back when the full text is empty', () => {
    expect(formatNameAvatarText('')).toBe('员');
    expect(formatNameAvatarText(undefined, 'A')).toBe('A');
  });

  it('accepts visual customization props', () => {
    const { container } = render(
      <NameAvatar backgroundColor="#111827" color="#ffffff" fullText="张小明" size={48} />
    );
    const avatar = container.querySelector('.name-avatar') as HTMLElement;

    expect(avatar.textContent).toBe('小明');
    expect(avatar.style.getPropertyValue('--name-avatar-size')).toBe('48px');
    expect(avatar.style.getPropertyValue('--name-avatar-color')).toBe('#ffffff');
    expect(avatar.style.getPropertyValue('--name-avatar-background')).toBe('#111827');
  });
});
