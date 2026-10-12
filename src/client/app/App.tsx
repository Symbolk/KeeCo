import { ProConfigProvider } from '@ant-design/pro-components';
import { AuthChallengeProvider } from '@keeco/shared/auth/core';
import { languageOptions, type LanguageCode } from '@keeco/shared/domain/i18n';
import {
  applyThemeToDocument,
  coerceThemePackageId,
  createTypographyCssVars,
  defaultAppearanceFontId,
  defaultAppearanceFontSizeLevel,
  defaultCustomThemeColor,
  defaultThemePackageId,
  isThemeMode,
  normalizeAppearanceFontId,
  normalizeAppearanceFontSizeLevel,
  normalizeCustomThemeColor,
  normalizeThemeSelectionId,
  resolveAppearanceFontSizePx,
  resolveAppearanceFontStack,
  resolveThemeMode,
  themeClass,
  type AppearanceFontId,
  type AppearanceFontSizeLevel,
  type ThemeCssVars,
  type ThemeMode,
  type ThemeSelectionId
} from '@keeco/shared/theme';
import { BrandLoading } from '@keeco/components/basic';
import {
  App as AntApp,
  ComponentsProvider as ConfigProvider,
  Empty,
  theme as antdTheme
} from '@keeco/components/basic';
import enUS from 'antd/locale/en_US';
import jaJP from 'antd/locale/ja_JP';
import koKR from 'antd/locale/ko_KR';
import zhCN from 'antd/locale/zh_CN';
import zhTW from 'antd/locale/zh_TW';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router-dom';
import {
  createSystemAppearanceTheme,
  mergeSystemComponents
} from '../shared/systemAppearance/tokens';
import { useSystemAppearance } from '../shared/systemAppearance/useSystemAppearance';
import ModelSetupGuide from './onboarding/ModelSetupGuide';
import { createAppChromeStyle, resolveAppThemePalette } from './siteConfig';
import { AppSitePreferencesContext } from './sitePreferences';

const THEME_STORAGE_KEY = 'tlaic.app.themeMode';
const THEME_PACKAGE_STORAGE_KEY = 'tlaic.app.themePackageId';
const CUSTOM_THEME_COLOR_STORAGE_KEY = 'tlaic.app.customThemeColor.v1';
const LEGACY_THEME_PALETTE_STORAGE_KEY = 'tlaic.app.themePalette';
const LEGACY_THEME_PALETTE_VERSION_STORAGE_KEY = 'tlaic.app.themePaletteVersion';
const FONT_ID_STORAGE_KEY = 'tlaic.app.fontId';
const FONT_SIZE_STORAGE_KEY = 'tlaic.app.fontSize';
const antdLocaleMap = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'en-US': enUS,
  'ja-JP': jaJP,
  'ko-KR': koKR
} satisfies Record<LanguageCode, typeof zhCN>;

function readStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(value) ? value : 'system';
  } catch {
    return 'system';
  }
}

function readStoredThemePackageId(): ThemeSelectionId {
  if (typeof window === 'undefined') return defaultThemePackageId;
  try {
    // Legacy palette preference is ignored; fall back to the platform default
    // package, which carries the same product violet.
    window.localStorage.removeItem(LEGACY_THEME_PALETTE_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_THEME_PALETTE_VERSION_STORAGE_KEY);
    return (
      normalizeThemeSelectionId(window.localStorage.getItem(THEME_PACKAGE_STORAGE_KEY)) ??
      defaultThemePackageId
    );
  } catch {
    return defaultThemePackageId;
  }
}

function readStoredCustomThemeColor(): string {
  if (typeof window === 'undefined') return defaultCustomThemeColor;
  try {
    return normalizeCustomThemeColor(window.localStorage.getItem(CUSTOM_THEME_COLOR_STORAGE_KEY));
  } catch {
    return defaultCustomThemeColor;
  }
}

function readStoredFontId(): AppearanceFontId {
  if (typeof window === 'undefined') return defaultAppearanceFontId;
  try {
    return (
      normalizeAppearanceFontId(window.localStorage.getItem(FONT_ID_STORAGE_KEY)) ??
      defaultAppearanceFontId
    );
  } catch {
    return defaultAppearanceFontId;
  }
}

function readStoredFontSize(): AppearanceFontSizeLevel {
  if (typeof window === 'undefined') return defaultAppearanceFontSizeLevel;
  try {
    return (
      normalizeAppearanceFontSizeLevel(window.localStorage.getItem(FONT_SIZE_STORAGE_KEY)) ??
      defaultAppearanceFontSizeLevel
    );
  } catch {
    return defaultAppearanceFontSizeLevel;
  }
}

function readSystemPrefersDark() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

function useSystemPrefersDark() {
  const [systemPrefersDark, setSystemPrefersDark] = useState(() => readSystemPrefersDark());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches);

    setSystemPrefersDark(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  return systemPrefersDark;
}

/** App 应用根：ConfigProvider + Suspense + Outlet。 */
export default function AppRoot() {
  const { style: systemStyle } = useSystemAppearance();
  const systemTheme = createSystemAppearanceTheme(systemStyle);
  const { i18n } = useTranslation();
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredThemeMode());
  const [themePackageId, setThemePackageId] = useState<ThemeSelectionId>(() =>
    readStoredThemePackageId()
  );
  const [customThemeColor, setCustomThemeColor] = useState(() => readStoredCustomThemeColor());
  const [fontId, setFontId] = useState<AppearanceFontId>(() => readStoredFontId());
  const [fontSize, setFontSize] = useState<AppearanceFontSizeLevel>(() => readStoredFontSize());
  const systemPrefersDark = useSystemPrefersDark();
  const resolvedThemeMode = resolveThemeMode(themeMode, systemPrefersDark);
  const themePalette = resolveAppThemePalette(themePackageId, customThemeColor, resolvedThemeMode);
  const currentLanguage = languageOptions.some((option) => option.value === i18n.language)
    ? (i18n.language as LanguageCode)
    : 'zh-CN';

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // Storage can be unavailable in private browsing; the live preference still applies.
    }
  }, [themeMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_PACKAGE_STORAGE_KEY, themePackageId);
      window.localStorage.removeItem(LEGACY_THEME_PALETTE_STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_THEME_PALETTE_VERSION_STORAGE_KEY);
    } catch {
      // Storage can be unavailable in private browsing; the live preference still applies.
    }
  }, [themePackageId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CUSTOM_THEME_COLOR_STORAGE_KEY, customThemeColor);
    } catch {
      // Storage can be unavailable in private browsing; the live preference still applies.
    }
  }, [customThemeColor]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FONT_ID_STORAGE_KEY, fontId);
    } catch {
      // Storage can be unavailable in private browsing; the live preference still applies.
    }
  }, [fontId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(fontSize));
    } catch {
      // Storage can be unavailable in private browsing; the live preference still applies.
    }
  }, [fontSize]);

  useEffect(() => {
    if (themePackageId === 'custom') return;
    const next = coerceThemePackageId(themePackageId, resolvedThemeMode);
    if (next !== themePackageId) setThemePackageId(next);
  }, [resolvedThemeMode, themePackageId]);

  useEffect(() => {
    document.documentElement.lang = currentLanguage;
  }, [currentLanguage]);

  const algorithms = useMemo(() => {
    return [resolvedThemeMode === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm];
  }, [resolvedThemeMode]);

  const themeCssVars = useMemo(
    () => createAppChromeStyle(themePalette, resolvedThemeMode),
    [resolvedThemeMode, themePalette]
  );
  const rootStyle = useMemo(
    () => ({ ...themeCssVars, ...createTypographyCssVars(fontId, fontSize) }),
    [themeCssVars, fontId, fontSize]
  );

  useEffect(() => {
    return applyThemeToDocument(themeCssVars as ThemeCssVars, resolvedThemeMode);
  }, [resolvedThemeMode, themeCssVars]);
  const shellClassName = `self-theme ${themeClass(resolvedThemeMode)}`;
  const isDarkTheme = resolvedThemeMode === 'dark';
  const focusShadow = `0 0 0 3px color-mix(in srgb, ${themePalette.primary} ${
    isDarkTheme ? 18 : 10
  }%, transparent)`;

  return (
    <ConfigProvider
      button={{ color: 'default', variant: 'text' }}
      empty={{ image: Empty.PRESENTED_IMAGE_SIMPLE }}
      locale={antdLocaleMap[currentLanguage]}
      theme={{
        algorithm: algorithms,
        token: {
          colorPrimary: themePalette.primary,
          colorPrimaryHover: themeCssVars['--tlaic-color-primary-hover'],
          colorPrimaryBg: themeCssVars['--tlaic-color-primary-soft'],
          colorInfo: themePalette.info,
          colorSuccess: themePalette.success,
          colorWarning: themePalette.warning,
          colorError: themePalette.error,
          colorLink: themePalette.info,
          colorBgLayout: themeCssVars['--app-bg'],
          colorBgContainer: themeCssVars['--tlaic-color-bg-container'],
          colorBgElevated: themeCssVars['--tlaic-color-bg-elevated'],
          colorTextBase: themeCssVars['--tlaic-color-text-body'],
          colorText: themeCssVars['--tlaic-color-text-body'],
          colorTextHeading: themeCssVars['--tlaic-color-text-heading'],
          colorTextSecondary: themeCssVars['--tlaic-color-text-secondary'],
          colorTextDescription: themeCssVars['--tlaic-color-text-secondary'],
          colorTextTertiary: themeCssVars['--tlaic-color-text-tertiary'],
          colorBorder: themeCssVars['--tlaic-color-border'],
          colorSplit: themeCssVars['--tlaic-color-split'],
          controlHeight: 38,
          controlHeightSM: 32,
          controlHeightLG: 44,
          borderRadius: 8,
          fontFamily: resolveAppearanceFontStack(fontId),
          fontSize: resolveAppearanceFontSizePx(fontSize),
          ...systemTheme.token
        },
        components: mergeSystemComponents(
          {
            Button: {
              defaultBg: themeCssVars['--tlaic-color-bg-container'],
              defaultBorderColor: themeCssVars['--tlaic-color-border'],
              defaultHoverBg: themeCssVars['--tlaic-color-bg-fill'],
              defaultHoverBorderColor: themePalette.primary,
              defaultHoverColor: themePalette.primary,
              fontWeight: 600,
              primaryShadow: 'none',
              defaultShadow: 'none',
              dangerShadow: 'none'
            },
            Card: {
              headerBg: themeCssVars['--tlaic-color-bg-container'],
              headerFontSize: 15
            },
            Input: {
              activeBorderColor: themePalette.primary,
              activeShadow: focusShadow,
              hoverBorderColor: themePalette.primary
            },
            Select: {
              activeBorderColor: themePalette.primary,
              activeOutlineColor: `color-mix(in srgb, ${themePalette.primary} ${isDarkTheme ? 18 : 10}%, transparent)`,
              hoverBorderColor: themePalette.primary
            },
            Table: {
              borderColor: themeCssVars['--tlaic-color-split'],
              headerBg: themeCssVars['--tlaic-color-bg-fill'],
              headerColor: themeCssVars['--tlaic-color-text-heading'],
              rowHoverBg: themeCssVars['--tlaic-color-bg-fill'],
              rowSelectedBg: themeCssVars['--tlaic-color-primary-soft']
            }
          },
          systemStyle
        )
      }}
    >
      <ProConfigProvider dark={isDarkTheme}>
        <AntApp>
          <AppSitePreferencesContext.Provider
            value={{
              themeMode,
              resolvedThemeMode,
              themePackageId,
              customThemeColor,
              fontId,
              fontSize,
              setThemeMode,
              setThemePackageId,
              setCustomThemeColor,
              setFontId,
              setFontSize
            }}
          >
            <div className={shellClassName} style={rootStyle}>
              <AuthChallengeProvider appearance={resolvedThemeMode}>
                <Suspense fallback={<BrandLoading />}>
                  <Outlet />
                  <ModelSetupGuide />
                </Suspense>
              </AuthChallengeProvider>
            </div>
          </AppSitePreferencesContext.Provider>
        </AntApp>
      </ProConfigProvider>
    </ConfigProvider>
  );
}
