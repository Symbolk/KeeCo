import { createContext, useContext } from 'react';
import {
  defaultAppearanceFontId,
  defaultAppearanceFontSizeLevel,
  defaultCustomThemeColor,
  defaultThemePackageId,
  type AppearanceFontId,
  type AppearanceFontSizeLevel,
  type ResolvedThemeMode,
  type ThemeMode,
  type ThemeSelectionId
} from '@keeco/shared/theme';

export interface AppSitePreferences {
  themeMode: ThemeMode;
  resolvedThemeMode: ResolvedThemeMode;
  themePackageId: ThemeSelectionId;
  customThemeColor: string;
  fontId: AppearanceFontId;
  fontSize: AppearanceFontSizeLevel;
  setThemeMode: (themeMode: ThemeMode) => void;
  setThemePackageId: (themePackageId: ThemeSelectionId) => void;
  setCustomThemeColor: (color: string) => boolean | void;
  setFontId: (fontId: AppearanceFontId) => void;
  setFontSize: (fontSize: AppearanceFontSizeLevel) => void;
}

export const AppSitePreferencesContext = createContext<AppSitePreferences>({
  themeMode: 'system',
  resolvedThemeMode: 'light',
  themePackageId: defaultThemePackageId,
  customThemeColor: defaultCustomThemeColor,
  fontId: defaultAppearanceFontId,
  fontSize: defaultAppearanceFontSizeLevel,
  setThemeMode: () => undefined,
  setThemePackageId: () => undefined,
  setCustomThemeColor: () => undefined,
  setFontId: () => undefined,
  setFontSize: () => undefined
});

export function useAppSitePreferences() {
  return useContext(AppSitePreferencesContext);
}
