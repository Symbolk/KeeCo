import { expect, it, vi } from 'vitest';

it('follows the shared language choice without asking the companion host to save it', async () => {
  const setLanguage = vi.fn(async () => {
    throw new Error('The companion cannot persist desktop settings');
  });
  vi.stubGlobal('keecoHost', {
    companionWindow: true,
    getLanguage: async () => 'zh-CN',
    setLanguage
  });
  try {
    localStorage.setItem('tlaic.language', 'zh-CN');
    const { setupI18n } = await import('./i18n');
    const i18n = setupI18n();
    await vi.waitFor(() => expect(i18n.language).toBe('zh-CN'));
    localStorage.setItem('tlaic.language', 'en-US');
    window.dispatchEvent(new StorageEvent('storage', { key: 'tlaic.language', newValue: 'en-US' }));
    await vi.waitFor(() => expect(i18n.language).toBe('en-US'));
    expect(setLanguage).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    localStorage.clear();
  }
});
