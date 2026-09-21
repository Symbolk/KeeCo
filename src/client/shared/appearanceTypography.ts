import type { CSSProperties } from 'react';

export type AppearanceFontId = 'heiti' | 'yahei' | 'songti';
export type AppearanceFontSizeLevel = 1 | 2 | 3 | 4;
export type AppearanceDensity = 'comfortable' | 'default' | 'compact';
export type AppearanceRadius = 'small' | 'medium' | 'large';

export interface AppearanceFontPackage {
  id: AppearanceFontId;
  labelKey: string;
  stack: string;
}

export const defaultAppearanceFontId: AppearanceFontId = 'yahei';
export const defaultAppearanceFontSizeLevel: AppearanceFontSizeLevel = 2;

export const appearanceFontIds: AppearanceFontId[] = ['heiti', 'yahei', 'songti'];

export const appearanceFontPackages: Record<AppearanceFontId, AppearanceFontPackage> = {
  heiti: {
    id: 'heiti',
    labelKey: 'settings.appearance.fonts.heiti',
    stack: '"SimHei", "Heiti SC", "STHeiti", "Noto Sans SC", sans-serif'
  },
  yahei: {
    id: 'yahei',
    labelKey: 'settings.appearance.fonts.yahei',
    stack: '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'
  },
  songti: {
    id: 'songti',
    labelKey: 'settings.appearance.fonts.songti',
    stack: '"SimSun", "Songti SC", "STSong", "Noto Serif SC", serif'
  }
};

export const appearanceFontSizeLevels: AppearanceFontSizeLevel[] = [1, 2, 3, 4];

const appearanceFontSizePxMap: Record<AppearanceFontSizeLevel, number> = {
  1: 12,
  2: 14,
  3: 16,
  4: 18
};

export function isAppearanceFontId(value: unknown): value is AppearanceFontId {
  return typeof value === 'string' && appearanceFontIds.includes(value as AppearanceFontId);
}

export function isAppearanceFontSizeLevel(value: unknown): value is AppearanceFontSizeLevel {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    appearanceFontSizeLevels.includes(value as AppearanceFontSizeLevel)
  );
}

export function normalizeAppearanceFontId(value: unknown): AppearanceFontId | undefined {
  return isAppearanceFontId(value) ? value : undefined;
}

export function normalizeAppearanceFontSizeLevel(
  value: unknown
): AppearanceFontSizeLevel | undefined {
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return isAppearanceFontSizeLevel(parsed) ? parsed : undefined;
  }
  return isAppearanceFontSizeLevel(value) ? value : undefined;
}

export function resolveAppearanceFontStack(fontId: AppearanceFontId = defaultAppearanceFontId) {
  return (
    appearanceFontPackages[fontId]?.stack ?? appearanceFontPackages[defaultAppearanceFontId].stack
  );
}

export function resolveAppearanceFontSizePx(
  level: AppearanceFontSizeLevel = defaultAppearanceFontSizeLevel
) {
  return appearanceFontSizePxMap[level] ?? appearanceFontSizePxMap[defaultAppearanceFontSizeLevel];
}

export function createTypographyCssVars(
  fontId: AppearanceFontId = defaultAppearanceFontId,
  level: AppearanceFontSizeLevel = defaultAppearanceFontSizeLevel
): CSSProperties {
  const fontSizePx = resolveAppearanceFontSizePx(level);
  const fontFamily = resolveAppearanceFontStack(fontId);
  return {
    '--tlaic-font-family': fontFamily,
    '--tlaic-font-size': `${fontSizePx}px`,
    '--tlaic-font-size-scale': String(fontSizePx / appearanceFontSizePxMap[2]),
    fontFamily,
    fontSize: `${fontSizePx}px`
  } as CSSProperties;
}
