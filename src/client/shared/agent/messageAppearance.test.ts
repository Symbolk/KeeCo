import { afterEach, describe, expect, it } from 'vitest';
import { messageAppearance, previewChrome } from './messageAppearance';

describe('messageAppearance', () => {
  afterEach(() => {
    document.documentElement.classList.remove('theme-dark');
  });

  it('follows the document theme class', () => {
    expect(messageAppearance()).toBe('light');
    document.documentElement.classList.add('theme-dark');
    expect(messageAppearance()).toBe('dark');
  });

  it('reads preview chrome from document theme tokens', () => {
    document.documentElement.style.setProperty('--app-text', '#abc123');
    document.documentElement.style.setProperty('--app-surface', '#111111');
    const chrome = previewChrome('dark');
    expect(chrome.scheme).toBe('dark');
    expect(chrome.text).toBe('#abc123');
    expect(chrome.background).toBe('#111111');
    document.documentElement.style.removeProperty('--app-text');
    document.documentElement.style.removeProperty('--app-surface');
  });
});
