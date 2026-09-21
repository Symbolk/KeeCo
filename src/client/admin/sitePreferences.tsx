import { createContext, useContext } from 'react';
import {
  defaultAppearanceFontId,
  defaultAppearanceFontSizeLevel,
  defaultThemePackageId,
  type AppearanceFontId,
  type AppearanceFontSizeLevel,
  type ResolvedThemeMode,
  type ThemeMode,
  type ThemePackageId
} from '@tlaic/shared/theme';

export interface AdminSitePreferences {
  themeMode: ThemeMode;
  resolvedThemeMode: ResolvedThemeMode;
  themePackageId: ThemePackageId;
  fontId: AppearanceFontId;
  fontSize: AppearanceFontSizeLevel;
  setThemeMode: (themeMode: ThemeMode) => void;
  setThemePackageId: (themePackageId: ThemePackageId) => void;
  setFontId: (fontId: AppearanceFontId) => void;
  setFontSize: (fontSize: AppearanceFontSizeLevel) => void;
}

export const AdminSitePreferencesContext = createContext<AdminSitePreferences>({
  themeMode: 'system',
  resolvedThemeMode: 'light',
  themePackageId: defaultThemePackageId,
  fontId: defaultAppearanceFontId,
  fontSize: defaultAppearanceFontSizeLevel,
  setThemeMode: () => undefined,
  setThemePackageId: () => undefined,
  setFontId: () => undefined,
  setFontSize: () => undefined
});

export function useAdminSitePreferences() {
  return useContext(AdminSitePreferencesContext);
}
