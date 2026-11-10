import { defaultCustomThemeColor, normalizeCustomThemeColor } from './theme';

export const CUSTOM_THEME_COLOR_STORAGE_KEY = 'tlaic.app.customThemeColor.v1';
const LEGACY_CUSTOM_THEME_COLOR_STORAGE_KEY = 'tlaic.app.customThemeColor';
const valid = (value: string | null): value is string =>
  value !== null && /^#[0-9a-f]{6}$/i.test(value);

export function readStoredCustomThemeColor(): string {
  if (typeof window === 'undefined') return defaultCustomThemeColor;
  try {
    const current = window.localStorage.getItem(CUSTOM_THEME_COLOR_STORAGE_KEY);
    if (valid(current)) return normalizeCustomThemeColor(current);
    const legacy = window.localStorage.getItem(LEGACY_CUSTOM_THEME_COLOR_STORAGE_KEY);
    if (valid(legacy)) {
      // Retain the old value for recovery if storage migration fails.
      writeCustomThemeColor(legacy);
      return normalizeCustomThemeColor(legacy);
    }
  } catch {
    /* Storage may be denied; the live default still works. */
  }
  return defaultCustomThemeColor;
}

export function writeCustomThemeColor(color: string): boolean {
  try {
    window.localStorage.setItem(CUSTOM_THEME_COLOR_STORAGE_KEY, normalizeCustomThemeColor(color));
    return true;
  } catch {
    return false;
  }
}

export function customThemePreferenceChanged(event: StorageEvent): boolean {
  return (
    event.key === null ||
    event.key === CUSTOM_THEME_COLOR_STORAGE_KEY ||
    event.key === LEGACY_CUSTOM_THEME_COLOR_STORAGE_KEY
  );
}
