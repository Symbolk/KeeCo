import { defaultThemePackageId, normalizeThemeSelectionId, type ThemeSelectionId } from './theme';

const THEME_PACKAGE_STORAGE_KEY = 'tlaic.app.themePackageId';
const THEME_PACKAGE_VERSION_KEY = 'tlaic.app.themePackageVersion';
const THEME_PACKAGE_VERSION = '2';

export function readStoredThemePackageId(): ThemeSelectionId {
  try {
    const storage = window.localStorage;
    const selection = storage.getItem(THEME_PACKAGE_STORAGE_KEY);
    // Earlier versions saved deep blue even when the user had never selected a color.
    if (selection === 'deepsea' && storage.getItem(THEME_PACKAGE_VERSION_KEY) === null) {
      return defaultThemePackageId;
    }
    return normalizeThemeSelectionId(selection) ?? defaultThemePackageId;
  } catch {
    return defaultThemePackageId;
  }
}

export function writeStoredThemePackageId(selection: ThemeSelectionId): void {
  try {
    const storage = window.localStorage;
    storage.setItem(THEME_PACKAGE_STORAGE_KEY, selection);
    storage.setItem(THEME_PACKAGE_VERSION_KEY, THEME_PACKAGE_VERSION);
    storage.removeItem('tlaic.app.themePalette');
    storage.removeItem('tlaic.app.themePaletteVersion');
  } catch {
    // The live selection still works when storage is unavailable.
  }
}

export function themePackagePreferenceChanged(event: StorageEvent): boolean {
  return (
    event.key === null ||
    event.key === THEME_PACKAGE_STORAGE_KEY ||
    event.key === THEME_PACKAGE_VERSION_KEY
  );
}
