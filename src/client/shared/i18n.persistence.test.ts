import { expect, it, vi } from 'vitest';

it('offers only two languages and restores the persisted choice after initialization', async () => {
  localStorage.setItem('tlaic.language', 'zh-TW');
  vi.resetModules();
  const module = await import('./i18n');
  expect(module.languageOptions).toEqual([
    { label: '简体中文', value: 'zh-CN' },
    { label: 'English', value: 'en-US' }
  ]);
  const first = module.setupI18n();
  expect(first.language).toBe('zh-CN');
  expect(localStorage.getItem('tlaic.language')).toBe('zh-CN');
  await first.changeLanguage('en-US');
  expect(localStorage.getItem('tlaic.language')).toBe('en-US');
  vi.resetModules();
  const reloaded = (await import('./i18n')).setupI18n();
  expect(reloaded.language).toBe('en-US');
  localStorage.setItem('tlaic.language', 'ko-KR');
  window.dispatchEvent(new StorageEvent('storage', { key: 'tlaic.language', newValue: 'ko-KR' }));
  await vi.waitFor(() => expect(localStorage.getItem('tlaic.language')).toBe('en-US'));
  localStorage.clear();
});
