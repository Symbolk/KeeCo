import { useDesktopStyle } from '../shared/systemAppearance/preferences';
import {
  createSystemAppearanceTheme,
  mergeSystemComponents
} from '../shared/systemAppearance/tokens';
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
import { languageOptions, type LanguageCode } from '@keeco/shared/domain/i18n';
import {
  applyThemeToDocument,
  coerceThemePackageId,
  createThemePackageCssVars,
  createTypographyCssVars,
  defaultAppearanceFontId,
  defaultAppearanceFontSizeLevel,
  defaultThemePackageId,
  getThemeHalf,
  isThemeMode,
  normalizeAppearanceFontId,
  normalizeAppearanceFontSizeLevel,
  normalizeThemePackageId,
  resolveAppearanceFontSizePx,
  resolveAppearanceFontStack,
  resolveThemeMode,
  themeClass,
  themePackagePalette,
  type AppearanceFontId,
  type AppearanceFontSizeLevel,
  type ThemeMode,
  type ThemePackageId
} from '@keeco/shared/theme';
import { BrandLoading } from '@keeco/components/basic';
import { AdminSitePreferencesContext } from './sitePreferences';

// Appearance is owned by the user-home settings surface. Every console reads
// the same persisted keys and no longer maintains console-specific choices.
const THEME_STORAGE_KEY = 'tlaic.app.themeMode';
const THEME_PACKAGE_STORAGE_KEY = 'tlaic.app.themePackageId';
const LEGACY_THEME_PALETTE_STORAGE_KEY = 'tlaic.app.themePalette';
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

function readStoredThemePackageId(): ThemePackageId {
  if (typeof window === 'undefined') return defaultThemePackageId;
  try {
    const value = window.localStorage.getItem(THEME_PACKAGE_STORAGE_KEY);
    const normalized = normalizeThemePackageId(value);
    if (normalized) return normalized;
    // Legacy palette preference is ignored; fall back to the platform default package.
    window.localStorage.removeItem(LEGACY_THEME_PALETTE_STORAGE_KEY);
    return defaultThemePackageId;
  } catch {
    return defaultThemePackageId;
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

const stockFormControlTokens = {
  controlHeight: 32,
  controlHeightSM: 24,
  controlHeightLG: 40,
  borderRadius: 6,
  borderRadiusLG: 6,
  borderRadiusSM: 4
};

const stockButtonTokens = {
  controlHeight: 32,
  controlHeightSM: 24,
  controlHeightLG: 32,
  paddingInline: 15,
  paddingInlineLG: 15,
  borderRadius: 8
};

/**
 * Admin 应用根。仅负责：
 *   - AntD ConfigProvider（主题、token）
 *   - 全局主题模式与内置主题包偏好
 *   - 全局字体与字号偏好
 *   - Suspense fallback
 *   - 渲染当前路由的 Outlet
 */
export default function AdminApp() {
  const { style: systemStyle } = useDesktopStyle();
  const systemTheme = createSystemAppearanceTheme(systemStyle);
  const { i18n } = useTranslation();
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredThemeMode());
  const [themePackageId, setThemePackageId] = useState<ThemePackageId>(() =>
    readStoredThemePackageId()
  );
  const [fontId, setFontId] = useState<AppearanceFontId>(() => readStoredFontId());
  const [fontSize, setFontSize] = useState<AppearanceFontSizeLevel>(() => readStoredFontSize());
  const systemPrefersDark = useSystemPrefersDark();
  const resolvedThemeMode = resolveThemeMode(themeMode, systemPrefersDark);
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
    } catch {
      // Storage can be unavailable in private browsing; the live preference still applies.
    }
  }, [themePackageId]);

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
    () => createThemePackageCssVars(themePackageId, resolvedThemeMode),
    [resolvedThemeMode, themePackageId]
  );

  const typographyCssVars = useMemo(
    () => createTypographyCssVars(fontId, fontSize),
    [fontId, fontSize]
  );

  const rootStyle = useMemo(
    () => ({ ...themeCssVars, ...typographyCssVars }),
    [themeCssVars, typographyCssVars]
  );

  useEffect(
    () => applyThemeToDocument(themeCssVars, resolvedThemeMode),
    [resolvedThemeMode, themeCssVars]
  );

  const themeHalf = getThemeHalf(themePackageId, resolvedThemeMode);
  const themePalette = themePackagePalette(themePackageId, resolvedThemeMode);
  const adminTokens = themeHalf.surfaces;
  const fontFamily = resolveAppearanceFontStack(fontId);
  const fontSizePx = resolveAppearanceFontSizePx(fontSize);

  return (
    <ConfigProvider
      button={{ color: 'default', variant: 'outlined' }}
      empty={{ image: Empty.PRESENTED_IMAGE_SIMPLE }}
      locale={antdLocaleMap[currentLanguage]}
      variant="outlined"
      theme={{
        algorithm: algorithms,
        token: {
          colorPrimary: themePalette.primary,
          colorInfo: themePalette.info,
          colorSuccess: themePalette.success,
          colorWarning: themePalette.warning,
          colorError: themePalette.error,
          colorLink: themePalette.info,
          colorBgLayout: adminTokens.bgContainer,
          colorBgContainer: adminTokens.bgContainer,
          colorBgElevated: adminTokens.bgElevated,
          colorFillTertiary: adminTokens.bgFill,
          colorTextBase: adminTokens.textHeading,
          colorText: adminTokens.textBody,
          colorTextSecondary: adminTokens.textSecondary,
          colorTextDescription: adminTokens.textSecondary,
          colorBorder: adminTokens.border,
          colorSplit: adminTokens.split,
          borderRadius: 8,
          controlHeight: 32,
          controlHeightSM: 24,
          controlHeightLG: 32,
          fontFamily,
          fontSize: fontSizePx,
          ...systemTheme.token
        },
        components: mergeSystemComponents(
          {
            Card: {
              headerBg: adminTokens.bgContainer,
              headerFontSize: Math.max(13, fontSizePx + 1)
            },
            Menu: {
              // Keep sider/nav menus on the Ant Design default, independent of
              // the 32px Button/controlHeight used by query and form actions.
              controlHeight: 40,
              itemHeight: 40,
              itemBorderRadius: 8,
              itemSelectedBg: 'var(--tlaic-color-primary-soft, var(--admin-color-primary-soft))',
              itemSelectedColor:
                'var(--tlaic-color-primary-on-soft, var(--admin-color-primary-on-soft))'
            },
            Table: {
              headerBg: adminTokens.bgFill,
              headerColor: adminTokens.textBody
            },
            Input: stockFormControlTokens,
            InputNumber: stockFormControlTokens,
            Select: stockFormControlTokens,
            TreeSelect: stockFormControlTokens,
            Cascader: stockFormControlTokens,
            DatePicker: stockFormControlTokens,
            Mentions: stockFormControlTokens,
            Button: stockButtonTokens
          },
          systemStyle
        )
      }}
    >
      <AntApp>
        <AdminSitePreferencesContext.Provider
          value={{
            themeMode,
            resolvedThemeMode,
            themePackageId,
            fontId,
            fontSize,
            setThemeMode,
            setThemePackageId,
            setFontId,
            setFontSize
          }}
        >
          <div className={`app-theme ${themeClass(resolvedThemeMode)}`} style={rootStyle}>
            <Suspense fallback={<BrandLoading />}>
              <Outlet />
            </Suspense>
          </div>
        </AdminSitePreferencesContext.Provider>
      </AntApp>
    </ConfigProvider>
  );
}
