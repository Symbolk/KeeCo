import type { CSSProperties } from 'react';
import {
  createThemeCssVars,
  customThemePalette,
  defaultThemePalette,
  themePackagePalette,
  type ResolvedThemeMode,
  type ThemePalette,
  type ThemeSelectionId
} from '@keeco/shared/theme';

type AppSiteCSSVars = CSSProperties & Record<`--${string}`, string>;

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

/** Legacy app names are aliases of the same semantic tokens used by management and portals. */
export function createAppChromeStyle(
  palette: ThemePalette,
  mode: ResolvedThemeMode
): AppSiteCSSVars {
  const shared = createThemeCssVars(palette, mode);
  const aliases: Record<string, string> = {
    'app-bg': 'bg-container',
    'app-surface': 'bg-container',
    'app-surface-soft': 'bg-fill',
    'app-surface-alt': 'bg-fill',
    'app-border': 'border',
    'app-border-soft': 'split',
    'app-heading': 'text-heading',
    'app-text': 'text-body',
    'app-muted': 'text-secondary',
    'app-subtle': 'text-tertiary',
    'app-primary': 'primary',
    'app-primary-hover': 'primary-hover',
    'app-primary-soft': 'primary-soft',
    'app-success': 'success',
    'app-warning': 'warning',
    'app-error': 'error',
    'app-danger': 'danger',
    'app-ai': 'model',
    'app-runtime': 'runtime',
    'aurora-panel': 'bg-container',
    'aurora-border': 'border',
    'aurora-muted': 'text-secondary',
    'aurora-heading': 'text-heading',
    'aurora-soft': 'bg-fill',
    'aurora-accent': 'info',
    'aurora-accent-strong': 'primary',
    'aurora-accent-mint': 'runtime',
    'aurora-accent-soft': 'primary-soft'
  };
  const chrome: AppSiteCSSVars = { ...shared };
  for (const [alias, role] of Object.entries(aliases))
    chrome[`--${alias}`] = shared[`--tlaic-color-${role}`];
  chrome['--app-card-shadow'] = shared['--tlaic-shadow-card'];
  chrome['--app-float-shadow'] = shared['--tlaic-shadow-popup'];
  return chrome;
}

export const appSiteStyle = createAppChromeStyle(appThemePalette, 'light');
export const appDarkSiteStyle = createAppChromeStyle(
  themePackagePalette('default', 'dark'),
  'dark'
);
