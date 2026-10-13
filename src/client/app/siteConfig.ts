import { createComponentThemeStyle as createAppChromeStyle } from '@keeco/components/basic/themeStyle';
export { createAppChromeStyle };
import {
  customThemePalette,
  defaultThemePalette,
  themePackagePalette,
  type ResolvedThemeMode,
  type ThemePalette,
  type ThemeSelectionId
} from '@keeco/shared/theme';

export const appThemePalette = defaultThemePalette;
export const appSiteConfig = { header: { signOut: '退出登录' } } as const;

export function resolveAppThemePalette(
  selection: ThemeSelectionId,
  customColor: string,
  mode: ResolvedThemeMode
): ThemePalette {
  return selection === 'custom'
    ? customThemePalette(customColor, mode)
    : themePackagePalette(selection, mode);
}

export const appSiteStyle = createAppChromeStyle(appThemePalette, 'light');
export const appDarkSiteStyle = createAppChromeStyle(
  themePackagePalette('default', 'dark'),
  'dark'
);
