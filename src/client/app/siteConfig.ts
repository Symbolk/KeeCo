import type { CSSProperties } from 'react';
import {
  createThemeCssVars,
  customThemePalette,
  themePackagePalette,
  type ResolvedThemeMode,
  type ThemePalette,
  type ThemeSelectionId
} from '@tlaic/shared/theme';

type AppSiteCSSVars = CSSProperties & Record<`--${string}`, string>;

const appCommonTheme = {
  panel: '#FFFFFF',
  container: '#FFFFFF',
  border: '#CBD5E1',
  split: '#E2E8F0',
  heading: '#0F172A',
  text: '#334155',
  muted: '#64748B',
  subtle: '#94A3B8',
  soft: '#F8FAFC',
  primary: '#7C3AED',
  primaryHover: '#6D28D9',
  primarySoft: '#F3E8FF',
  success: '#22C55E',
  warning: '#FA8C16',
  error: '#F5222D',
  ai: '#722ED1',
  runtime: '#13C2C2',
  accent: '#7C3AED',
  accentStrong: '#7C3AED',
  accentMint: '#13C2C2',
  accentSoft: 'rgba(124, 58, 237, 0.12)',
  backgroundStart: '#FFFFFF',
  backgroundEnd: '#FFFFFF',
  shadowCard: '0 1px 2px rgba(15, 23, 42, 0.04), 0 8px 24px rgba(15, 23, 42, 0.06)',
  shadowFloat: '0 16px 40px rgba(15, 23, 42, 0.12)'
} as const;

export const appThemePalette: ThemePalette = {
  primary: appCommonTheme.primary,
  info: appCommonTheme.primary,
  success: appCommonTheme.success,
  warning: appCommonTheme.warning,
  error: appCommonTheme.error
};

export const appSiteConfig = {
  header: {
    signOut: '退出登录'
  },
  theme: appCommonTheme
} as const;

export function resolveAppThemePalette(
  themeSelectionId: ThemeSelectionId,
  customThemeColor: string,
  resolvedMode: ResolvedThemeMode
): ThemePalette {
  return themeSelectionId === 'custom'
    ? customThemePalette(customThemeColor, resolvedMode)
    : themePackagePalette(themeSelectionId, resolvedMode);
}

export const appSiteStyle: AppSiteCSSVars = {
  '--app-bg': appSiteConfig.theme.backgroundStart,
  '--app-surface': appSiteConfig.theme.container,
  '--app-surface-soft': appSiteConfig.theme.soft,
  '--app-border': appSiteConfig.theme.border,
  '--app-border-soft': appSiteConfig.theme.split,
  '--app-heading': appSiteConfig.theme.heading,
  '--app-text': appSiteConfig.theme.text,
  '--app-muted': appSiteConfig.theme.muted,
  '--app-subtle': appSiteConfig.theme.subtle,
  '--app-primary': appSiteConfig.theme.primary,
  '--app-primary-hover': appSiteConfig.theme.primaryHover,
  '--app-primary-soft': appSiteConfig.theme.primarySoft,
  '--app-success': appSiteConfig.theme.success,
  '--app-warning': appSiteConfig.theme.warning,
  '--app-error': appSiteConfig.theme.error,
  '--app-ai': appSiteConfig.theme.ai,
  '--app-runtime': appSiteConfig.theme.runtime,
  '--app-card-shadow': appSiteConfig.theme.shadowCard,
  '--app-float-shadow': appSiteConfig.theme.shadowFloat,
  '--aurora-panel': appSiteConfig.theme.panel,
  '--aurora-border': appSiteConfig.theme.border,
  '--aurora-muted': appSiteConfig.theme.muted,
  '--aurora-heading': appSiteConfig.theme.heading,
  '--aurora-soft': appSiteConfig.theme.soft,
  '--aurora-accent': appSiteConfig.theme.accent,
  '--aurora-accent-strong': appSiteConfig.theme.accentStrong,
  '--aurora-accent-mint': appSiteConfig.theme.accentMint,
  '--aurora-accent-soft': appSiteConfig.theme.accentSoft,
  '--tlaic-color-bg-layout': appSiteConfig.theme.backgroundStart,
  '--tlaic-color-bg-container': appSiteConfig.theme.container,
  '--tlaic-color-bg-elevated': appSiteConfig.theme.container,
  '--tlaic-color-bg-fill': appSiteConfig.theme.soft,
  '--admin-color-bg-layout': appSiteConfig.theme.backgroundStart,
  '--admin-color-bg-container': appSiteConfig.theme.container,
  '--admin-color-bg-elevated': appSiteConfig.theme.container,
  '--admin-color-bg-fill': appSiteConfig.theme.soft
};

export const appDarkSiteStyle: AppSiteCSSVars = {
  '--app-bg': '#0F172A',
  '--app-surface': '#111827',
  '--app-surface-soft': 'rgba(30, 41, 59, 0.72)',
  '--app-border': 'rgba(148, 163, 184, 0.28)',
  '--app-border-soft': 'rgba(148, 163, 184, 0.18)',
  '--app-heading': '#F8FAFC',
  '--app-text': '#E2E8F0',
  '--app-muted': '#CBD5E1',
  '--app-subtle': '#94A3B8',
  '--app-primary': '#8B5CF6',
  '--app-primary-hover': '#A78BFA',
  '--app-primary-soft': 'rgba(139, 92, 246, 0.18)',
  '--app-success': '#4ADE80',
  '--app-warning': '#FDBA74',
  '--app-error': '#F87171',
  '--app-ai': '#C084FC',
  '--app-runtime': '#2DD4BF',
  '--app-card-shadow': '0 1px 2px rgba(0, 0, 0, 0.16), 0 8px 24px rgba(0, 0, 0, 0.22)',
  '--app-float-shadow': '0 16px 40px rgba(0, 0, 0, 0.34)',
  '--aurora-panel': '#111827',
  '--aurora-border': 'rgba(148, 163, 184, 0.28)',
  '--aurora-muted': '#CBD5E1',
  '--aurora-heading': '#F8FAFC',
  '--aurora-soft': 'rgba(148, 163, 184, 0.12)',
  '--aurora-accent': '#8B5CF6',
  '--aurora-accent-strong': '#A78BFA',
  '--aurora-accent-mint': '#2DD4BF',
  '--aurora-accent-soft': 'rgba(139, 92, 246, 0.18)',
  '--tlaic-color-bg-layout': '#0F172A',
  '--tlaic-color-bg-container': '#111827',
  '--tlaic-color-bg-elevated': '#1E293B',
  '--tlaic-color-bg-fill': 'rgba(148, 163, 184, 0.12)',
  '--admin-color-bg-layout': '#0F172A',
  '--admin-color-bg-container': '#111827',
  '--admin-color-bg-elevated': '#1E293B',
  '--admin-color-bg-fill': 'rgba(148, 163, 184, 0.12)'
};

export function createAppChromeStyle(
  themePalette: ThemePalette,
  resolvedMode: ResolvedThemeMode
): AppSiteCSSVars {
  const shared = createThemeCssVars(themePalette, resolvedMode);
  const chrome: AppSiteCSSVars = {
    ...shared,
    ...(resolvedMode === 'dark' ? appDarkSiteStyle : appSiteStyle)
  };
  // Surfaces stay app-owned, but the primary accent set follows the active
  // theme package so a non-default package recolors both antd controls and the
  // app chrome. AI/runtime identity accents stay app-owned.
  chrome['--app-primary'] = shared['--tlaic-color-primary'];
  chrome['--app-primary-hover'] = shared['--tlaic-color-primary-hover'];
  chrome['--app-primary-soft'] = shared['--tlaic-color-primary-soft'];
  chrome['--aurora-accent'] = shared['--tlaic-color-info'];
  chrome['--aurora-accent-strong'] = shared['--tlaic-color-primary'];
  chrome['--aurora-accent-soft'] = shared['--tlaic-color-primary-soft'];
  return chrome;
}
