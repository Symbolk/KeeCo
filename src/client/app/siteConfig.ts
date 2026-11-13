import { createComponentThemeStyle as createAppChromeStyle } from '@keeco/components/basic/themeStyle';
export { createAppChromeStyle };
import {
  customThemePalette,
  defaultThemePackageId,
  defaultThemePalette,
  resolveBrandAccent,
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
  mode: ResolvedThemeMode,
  brandColor?: string
): ThemePalette {
  if (selection === 'custom') return customThemePalette(customColor, mode);
  const palette = themePackagePalette(selection, mode);
  // The legacy blue package follows site branding; explicit accents stay independent.
  if (selection !== 'default') return palette;
  const primary = resolveBrandAccent(brandColor, palette.primary);
  return primary === palette.primary ? palette : { ...palette, primary, info: primary };
}

export const appSiteStyle = createAppChromeStyle(appThemePalette, 'light');
export const appDarkSiteStyle = createAppChromeStyle(
  themePackagePalette(defaultThemePackageId, 'dark'),
  'dark'
);
