import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  CUSTOM_THEME_COLOR_STORAGE_KEY,
  customThemePreferenceChanged,
  readStoredCustomThemeColor,
  writeCustomThemeColor
} from './customThemePreference';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());
it('migrates an old color without destroying the recovery value', () => {
  localStorage.setItem('tlaic.app.customThemeColor', '#123456');
  expect(readStoredCustomThemeColor()).toBe('#123456');
  expect(localStorage.getItem(CUSTOM_THEME_COLOR_STORAGE_KEY)).toBe('#123456');
  expect(localStorage.getItem('tlaic.app.customThemeColor')).toBe('#123456');
});
it('keeps the versioned value authoritative across reloads and storage events', () => {
  localStorage.setItem('tlaic.app.customThemeColor', '#123456');
  expect(writeCustomThemeColor('#aabbcc')).toBe(true);
  expect(readStoredCustomThemeColor()).toBe('#aabbcc');
  expect(
    customThemePreferenceChanged(
      new StorageEvent('storage', { key: CUSTOM_THEME_COLOR_STORAGE_KEY })
    )
  ).toBe(true);
  expect(customThemePreferenceChanged(new StorageEvent('storage', { key: 'unrelated' }))).toBe(
    false
  );
});
it('reports failed persistence and leaves the previous preference intact', () => {
  localStorage.setItem(CUSTOM_THEME_COLOR_STORAGE_KEY, '#123456');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Denied', 'SecurityError');
  });
  expect(writeCustomThemeColor('#abcdef')).toBe(false);
  expect(readStoredCustomThemeColor()).toBe('#123456');
});
