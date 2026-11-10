import { afterEach, describe, expect, it, vi } from 'vitest';
import { THEME_CHANGE_EVENT, applyThemeToDocument, resolveThemeStyleRoot } from './themeDom';

afterEach(() => {
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
});

describe('applyThemeToDocument', () => {
  it('makes theme variables available to body portals and announces the change', () => {
    const listener = vi.fn();
    window.addEventListener(THEME_CHANGE_EVENT, listener);

    const cleanup = applyThemeToDocument(
      {
        '--keeco-color-primary': '#475569',
        '--keeco-color-bg-container': '#171d25'
      },
      'dark'
    );

    expect(document.documentElement.classList.contains('theme-dark')).toBe(true);
    expect(document.documentElement.classList.contains('theme-light')).toBe(false);
    expect(getComputedStyle(document.body).getPropertyValue('--keeco-color-primary').trim()).toBe(
      '#475569'
    );
    expect(listener).toHaveBeenCalledTimes(1);

    cleanup();
    window.removeEventListener(THEME_CHANGE_EVENT, listener);

    expect(document.documentElement.classList.contains('theme-dark')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--keeco-color-primary')).toBe('');
  });
});

describe('resolveThemeStyleRoot', () => {
  it('prefers application theme roots before the document element', () => {
    const adminRoot = document.createElement('div');
    adminRoot.className = 'app-theme';
    document.body.append(adminRoot);

    expect(resolveThemeStyleRoot()).toBe(adminRoot);

    adminRoot.remove();
    const employeeRoot = document.createElement('div');
    employeeRoot.className = 'self-theme';
    document.body.append(employeeRoot);

    expect(resolveThemeStyleRoot()).toBe(employeeRoot);
  });
});
