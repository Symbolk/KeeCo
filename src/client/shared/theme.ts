export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedThemeMode = 'light' | 'dark';
export type ThemeColorRole = 'primary' | 'info' | 'success' | 'warning' | 'error';
export type ThemeSemanticRole = ThemeColorRole | 'model' | 'runtime';
export type ThemePalette = Record<ThemeColorRole, string>;
export type ThemeCssVars = Record<`--${string}`, string>;
export type ThemePackageId =
  | 'default'
  | 'deepsea'
  | 'sunshine'
  | 'forest'
  | 'dusk'
  | 'porcelain'
  | 'starry'
  | 'aurora'
  | 'amber'
  | 'cyan'
  | 'pink'
  | 'bluegray'
  | 'black';
export type ThemeSelectionId = ThemePackageId | 'custom';

export type ThemeSurfaceTokens = {
  bgLayout: string;
  bgContainer: string;
  bgElevated: string;
  bgFill: string;
  textHeading: string;
  textBody: string;
  textSecondary: string;
  textTertiary: string;
  border: string;
  split: string;
  shadowCard: string;
  shadowPopup: string;
  shadowModal: string;
};

export type ThemeSemanticBases = Record<ThemeSemanticRole, string>;

export type ThemeHalf = {
  surfaces: ThemeSurfaceTokens;
  semanticBases: ThemeSemanticBases;
};

export type ThemePackageAvailability = readonly ResolvedThemeMode[];

export type ThemePackage = {
  id: ThemePackageId;
  labelKey: string;
  /** Which resolved modes this package may be selected in. */
  availability: ThemePackageAvailability;
  light: ThemeHalf;
  dark: ThemeHalf;
};

export type ThemeSemanticScale = {
  base: string;
  hover: string;
  active: string;
  soft: string;
  border: string;
  onSoft: string;
  muted: string;
};

export const themeOptions: Array<{ labelKey: string; value: ThemeMode }> = [
  { labelKey: 'theme.system', value: 'system' },
  { labelKey: 'theme.light', value: 'light' },
  { labelKey: 'theme.dark', value: 'dark' }
];

export const themeColorRoles: Array<{ labelKey: string; role: ThemeColorRole }> = [
  { labelKey: 'theme.colors.primary', role: 'primary' },
  { labelKey: 'theme.colors.info', role: 'info' },
  { labelKey: 'theme.colors.success', role: 'success' },
  { labelKey: 'theme.colors.warning', role: 'warning' },
  { labelKey: 'theme.colors.error', role: 'error' }
];

export const themePackageIds: ThemePackageId[] = [
  'default',
  'deepsea',
  'sunshine',
  'forest',
  'dusk',
  'porcelain',
  'starry',
  'aurora',
  'amber',
  'cyan',
  'pink',
  'bluegray',
  'black'
];

/** Keep surfaces neutral while shared controls and resource avatars use the theme accent. */
export const productPrimaryBase: Record<ResolvedThemeMode, string> = {
  light: '#3264d6',
  dark: '#3264d6'
};
export const defaultCustomThemeColor = productPrimaryBase.light;
/** Older package ids remapped so stored preferences keep working. */
export const legacyThemePackageAliases: Record<string, ThemePackageId> = {
  ocean: 'deepsea',
  beach: 'deepsea',
  sunset: 'dusk',
  violet: 'porcelain',
  slate: 'default',
  mist: 'default',
  graphite: 'default'
};

/**
 * Theme design rules:
 * - Between packages: differentiate via primary (+ subtle layout tint / dark base hue).
 * - Within a package: keep surfaces/text/borders near-neutral and low-contrast;
 *   success/warning stay shared across packages.
 * - Platform-fixed reds (never themed by package):
 *   - error  = status / system failure (Alert, Tag, Form validate, unhealthy)
 *   - danger = destructive action (delete, revoke, logout, high-impact confirm)
 */
/** Status red — failures and abnormal states. */
export const fixedErrorBase: Record<ResolvedThemeMode, string> = {
  light: '#f5222d',
  dark: '#ff4d4f'
};

/** Action red — intentional destructive controls; slightly deeper than status. */
export const fixedDangerBase: Record<ResolvedThemeMode, string> = {
  light: '#dc2626',
  dark: '#f87171'
};

/** @deprecated Use fixedErrorBase / fixedDangerBase; kept for older imports. */
export const fixedDangerRed = fixedDangerBase;

const sharedStatusLight: Pick<ThemeSemanticBases, 'success' | 'warning' | 'error'> = {
  success: '#22c55e',
  warning: '#fa8c16',
  error: fixedErrorBase.light
};

const sharedStatusDark: Pick<ThemeSemanticBases, 'success' | 'warning' | 'error'> = {
  success: '#34d399',
  warning: '#fbbf24',
  error: fixedErrorBase.dark
};

/** Neutral text + soft edges shared by all light packages (within-theme cohesion). */
const lightNeutralChrome = {
  bgContainer: '#ffffff',
  bgElevated: '#ffffff',
  textHeading: '#171717',
  textBody: '#171717',
  textSecondary: '#5c5c5c',
  textTertiary: '#707070',
  border: '#d4d4d4',
  split: '#e5e5e5',
  shadowCard: '0 1px 2px rgba(0, 0, 0, 0.04)',
  shadowPopup: '0 4px 12px rgba(0, 0, 0, 0.06)',
  shadowModal: '0 8px 24px rgba(0, 0, 0, 0.08)'
} as const;

/** Neutral text + soft edges shared by all dark packages. */
const darkNeutralChrome = {
  textHeading: '#f5f5f5',
  textBody: '#ededed',
  textSecondary: '#b3b3b3',
  textTertiary: '#a3a3a3',
  border: '#444444',
  split: '#333333',
  shadowCard: '0 1px 2px rgba(0, 0, 0, 0.28)',
  shadowPopup: '0 4px 12px rgba(0, 0, 0, 0.34)',
  shadowModal: '0 8px 24px rgba(0, 0, 0, 0.42)'
} as const;

function makeLightSurfaces(bgLayout: string, bgFill: string): ThemeSurfaceTokens {
  return { ...lightNeutralChrome, bgLayout, bgFill };
}

function makeDarkSurfaces(
  bgLayout: string,
  bgContainer: string,
  bgElevated: string,
  bgFill: string
): ThemeSurfaceTokens {
  return { ...darkNeutralChrome, bgLayout, bgContainer, bgElevated, bgFill };
}

const defaultLightSurfaces = makeLightSurfaces('#ffffff', '#f7f7f7');
const defaultDarkSurfaces = makeDarkSurfaces('#171717', '#1c1c1c', '#242424', '#262626');

const defaultSemanticBases: ThemeSemanticBases = {
  primary: productPrimaryBase.light,
  info: productPrimaryBase.light,
  ...sharedStatusLight,
  model: productPrimaryBase.light,
  runtime: productPrimaryBase.light
};

function half(surfaces: ThemeSurfaceTokens, semanticBases: ThemeSemanticBases): ThemeHalf {
  return { surfaces, semanticBases };
}

function packageOf(
  id: ThemePackageId,
  lightSurfaces: ThemeSurfaceTokens,
  darkSurfaces: ThemeSurfaceTokens,
  lightBases: ThemeSemanticBases,
  darkBases: ThemeSemanticBases = lightBases,
  availability: ThemePackageAvailability = ['light', 'dark']
): ThemePackage {
  return {
    id,
    labelKey: `theme.packages.${id}.name`,
    availability,
    light: half(lightSurfaces, lightBases),
    dark: half(darkSurfaces, darkBases)
  };
}

/** Additional accents share neutral surfaces and keep status colors independent. */
function accentPackage(id: ThemePackageId, light: string, dark: string): ThemePackage {
  return packageOf(
    id,
    defaultLightSurfaces,
    defaultDarkSurfaces,
    { ...sharedStatusLight, primary: light, info: light, model: light, runtime: light },
    { ...sharedStatusDark, primary: dark, info: dark, model: dark, runtime: dark }
  );
}

export const adminThemePackages: Record<ThemePackageId, ThemePackage> = {
  black: accentPackage('black', '#171717', '#ededed'),
  amber: accentPackage('amber', '#b45309', '#fbbf24'),
  cyan: accentPackage('cyan', '#0e7490', '#22d3ee'),
  pink: accentPackage('pink', '#be185d', '#f472b6'),
  bluegray: accentPackage('bluegray', '#475569', '#94a3b8'),
  // KeeCo default — neutral surfaces and a single accent.
  default: packageOf('default', defaultLightSurfaces, defaultDarkSurfaces, defaultSemanticBases, {
    primary: productPrimaryBase.dark,
    info: productPrimaryBase.dark,
    ...sharedStatusDark,
    model: productPrimaryBase.dark,
    runtime: productPrimaryBase.dark
  }),
  // 深海 — deep cyan-blue, cooler than default.
  deepsea: packageOf(
    'deepsea',
    makeLightSurfaces('#e6f4fb', '#eef8fc'),
    makeDarkSurfaces('#041520', '#0a2233', '#123246', '#071a28'),
    {
      primary: '#0369a1',
      info: '#0284c7',
      ...sharedStatusLight,
      model: '#4f46e5',
      runtime: '#0891b2'
    },
    {
      primary: '#38bdf8',
      info: '#7dd3fc',
      ...sharedStatusDark,
      model: '#818cf8',
      runtime: '#22d3ee'
    }
  ),
  // 酷日暖阳 — warm amber sun.
  sunshine: packageOf(
    'sunshine',
    makeLightSurfaces('#fff6e8', '#fffaf0'),
    makeDarkSurfaces('#1c1206', '#2a1a0a', '#3d2710', '#201408'),
    {
      primary: '#ea580c',
      info: '#f59e0b',
      ...sharedStatusLight,
      model: '#c2410c',
      runtime: '#0d9488'
    },
    {
      primary: '#fb923c',
      info: '#fbbf24',
      ...sharedStatusDark,
      model: '#fdba74',
      runtime: '#2dd4bf'
    }
  ),
  // 森林 — true forest green (not teal).
  forest: packageOf(
    'forest',
    makeLightSurfaces('#e8f5ec', '#f0f9f3'),
    makeDarkSurfaces('#06140b', '#0e2214', '#163320', '#0a1a10'),
    {
      primary: '#15803d',
      info: '#16a34a',
      ...sharedStatusLight,
      model: '#166534',
      runtime: '#0f766e'
    },
    {
      primary: '#4ade80',
      info: '#86efac',
      ...sharedStatusDark,
      model: '#86efac',
      runtime: '#2dd4bf'
    }
  ),
  // 落日霞光 — coral sunset rose-orange.
  dusk: packageOf(
    'dusk',
    makeLightSurfaces('#fff1ec', '#fff7f4'),
    makeDarkSurfaces('#1a0c0e', '#2a1216', '#3d1c22', '#1e0e12'),
    {
      primary: '#e11d48',
      info: '#f43f5e',
      ...sharedStatusLight,
      model: '#be123c',
      runtime: '#0d9488'
    },
    {
      primary: '#fb7185',
      info: '#fda4af',
      ...sharedStatusDark,
      model: '#f9a8d4',
      runtime: '#2dd4bf'
    }
  ),
  // 青花瓷 — cobalt blue on porcelain white (not celadon teal).
  porcelain: packageOf(
    'porcelain',
    makeLightSurfaces('#f4f7fc', '#f8fafd'),
    makeDarkSurfaces('#0a1020', '#121a30', '#1c2744', '#0e1526'),
    {
      primary: '#1d4ed8',
      info: '#2563eb',
      ...sharedStatusLight,
      model: '#3730a3',
      runtime: '#0e7490'
    },
    {
      primary: '#60a5fa',
      info: '#93c5fd',
      ...sharedStatusDark,
      model: '#a5b4fc',
      runtime: '#22d3ee'
    }
  ),
  // 深邃星空 — deep indigo night, dark only.
  starry: packageOf(
    'starry',
    makeLightSurfaces('#eef0fb', '#f4f5fc'),
    makeDarkSurfaces('#030712', '#0a0f24', '#141b3a', '#060a18'),
    {
      primary: '#4338ca',
      info: '#4f46e5',
      ...sharedStatusLight,
      model: '#7c3aed',
      runtime: '#06b6d4'
    },
    {
      primary: '#818cf8',
      info: '#a5b4fc',
      ...sharedStatusDark,
      model: '#c4b5fd',
      runtime: '#22d3ee'
    },
    ['dark']
  ),
  // 北境流光 — aurora teal/violet, dark only.
  aurora: packageOf(
    'aurora',
    makeLightSurfaces('#eef9f6', '#f4fcfa'),
    makeDarkSurfaces('#031412', '#08201c', '#0f322c', '#051816'),
    {
      primary: '#0f766e',
      info: '#14b8a6',
      ...sharedStatusLight,
      model: '#7c3aed',
      runtime: '#06b6d4'
    },
    {
      primary: '#2dd4bf',
      info: '#5eead4',
      ...sharedStatusDark,
      model: '#a78bfa',
      runtime: '#67e8f9'
    },
    ['dark']
  )
};

export const defaultThemePackageId: ThemePackageId = 'default';

export const defaultThemePalette: ThemePalette = {
  primary: defaultSemanticBases.primary,
  info: defaultSemanticBases.info,
  success: defaultSemanticBases.success,
  warning: defaultSemanticBases.warning,
  error: defaultSemanticBases.error
};

/** @deprecated Prefer theme package surfaces; kept for Ant Design / legacy callers. */
export const adminThemeTokens: Record<ResolvedThemeMode, ThemeSurfaceTokens> = {
  light: defaultLightSurfaces,
  dark: defaultDarkSurfaces
};

const defaultPrimaryScale = deriveSemanticScale(
  defaultSemanticBases.primary,
  'light',
  defaultLightSurfaces
);

export const adminSemanticColors = {
  primaryHover: defaultPrimaryScale.hover,
  primaryMuted: defaultPrimaryScale.muted,
  primaryBorder: defaultPrimaryScale.border,
  primarySoft: defaultPrimaryScale.soft,
  model: defaultSemanticBases.model,
  runtime: defaultSemanticBases.runtime
};

export const auroraTokens = {
  primary: defaultThemePalette.primary,
  info: defaultThemePalette.info,
  blue: defaultThemePalette.info,
  indigo: defaultThemePalette.primary,
  purple: defaultThemePalette.primary,
  violet: defaultThemePalette.primary,
  success: defaultThemePalette.success,
  warning: defaultThemePalette.warning,
  error: defaultThemePalette.error
};

export function isThemeMode(value: string | null | undefined): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function normalizeThemePackageId(value: string | null | undefined): ThemePackageId | null {
  if (!value) return null;
  if (themePackageIds.includes(value as ThemePackageId)) return value as ThemePackageId;
  return legacyThemePackageAliases[value] ?? null;
}

export function isThemePackageId(value: string | null | undefined): value is ThemePackageId {
  return normalizeThemePackageId(value) !== null;
}

export function normalizeThemeSelectionId(
  value: string | null | undefined
): ThemeSelectionId | null {
  return value === 'custom' ? 'custom' : normalizeThemePackageId(value);
}

export function normalizeCustomThemeColor(
  value: unknown,
  fallback = defaultCustomThemeColor
): string {
  if (typeof value !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) {
    return fallback;
  }

  const normalized = value.toLowerCase();
  if (normalized.length === 7) return normalized;
  return `#${normalized
    .slice(1)
    .split('')
    .map((digit) => `${digit}${digit}`)
    .join('')}`;
}

export function isThemePackageAvailable(
  packageId: ThemePackageId | string | null | undefined,
  resolvedMode: ResolvedThemeMode
): boolean {
  const id = normalizeThemePackageId(packageId == null ? null : String(packageId));
  if (!id) return false;
  return adminThemePackages[id].availability.includes(resolvedMode);
}

export function listThemePackagesForMode(resolvedMode: ResolvedThemeMode): ThemePackageId[] {
  return themePackageIds.filter((id) => adminThemePackages[id].availability.includes(resolvedMode));
}

/** If the selected package cannot run in the current mode, fall back to default. */
export function coerceThemePackageId(
  packageId: ThemePackageId | string | null | undefined,
  resolvedMode: ResolvedThemeMode
): ThemePackageId {
  const id = normalizeThemePackageId(packageId == null ? null : String(packageId));
  if (id && isThemePackageAvailable(id, resolvedMode)) return id;
  return defaultThemePackageId;
}

export function resolveThemeMode(mode: ThemeMode, systemPrefersDark: boolean): ResolvedThemeMode {
  return mode === 'system' ? (systemPrefersDark ? 'dark' : 'light') : mode;
}

export function themeClass(mode: ThemeMode | ResolvedThemeMode): string {
  return mode === 'dark' ? 'theme-dark' : 'theme-light';
}

export function resolveThemePackage(packageId: string | null | undefined): ThemePackage {
  const id = normalizeThemePackageId(packageId) ?? defaultThemePackageId;
  return adminThemePackages[id];
}

export function getThemeHalf(
  packageId: ThemePackageId | string | null | undefined,
  resolvedMode: ResolvedThemeMode
): ThemeHalf {
  const id = coerceThemePackageId(packageId, resolvedMode);
  const themePackage = adminThemePackages[id];
  const mode = themePackage.availability.includes(resolvedMode)
    ? resolvedMode
    : themePackage.availability[0];
  const half = themePackage[mode];
  return {
    surfaces: half.surfaces,
    semanticBases: {
      ...half.semanticBases,
      error: fixedErrorBase[resolvedMode]
    }
  };
}

export function themePackagePalette(
  packageId: ThemePackageId | string | null | undefined,
  resolvedMode: ResolvedThemeMode = 'light'
): ThemePalette {
  const bases = getThemeHalf(packageId, resolvedMode).semanticBases;
  return {
    primary: bases.primary,
    info: bases.info,
    success: bases.success,
    warning: bases.warning,
    error: fixedErrorBase[resolvedMode]
  };
}

export function customThemePalette(
  primaryColor: string,
  resolvedMode: ResolvedThemeMode = 'light'
): ThemePalette {
  const primary = normalizeCustomThemeColor(primaryColor);
  const status = resolvedMode === 'dark' ? sharedStatusDark : sharedStatusLight;
  return {
    primary,
    info: primary,
    success: status.success,
    warning: status.warning,
    error: fixedErrorBase[resolvedMode]
  };
}

export function getCustomThemeHalf(
  primaryColor: string,
  resolvedMode: ResolvedThemeMode
): ThemeHalf {
  const primary = normalizeCustomThemeColor(primaryColor);
  const surfaces = resolvedMode === 'dark' ? defaultDarkSurfaces : defaultLightSurfaces;
  const status = resolvedMode === 'dark' ? sharedStatusDark : sharedStatusLight;
  return half(surfaces, {
    primary,
    info: primary,
    ...status,
    model: primary,
    runtime: primary
  });
}

export function normalizeThemePalette(value: unknown): ThemePalette {
  const source = parseThemePalette(value);

  return themeColorRoles.reduce<ThemePalette>(
    (palette, { role }) => ({
      ...palette,
      [role]:
        role === 'error'
          ? fixedErrorBase.light
          : normalizeHexColor(source?.[role], defaultThemePalette[role])
    }),
    { ...defaultThemePalette, error: fixedErrorBase.light }
  );
}

export function deriveSemanticScale(
  base: string,
  resolvedMode: ResolvedThemeMode,
  surface: ThemeSurfaceTokens
): ThemeSemanticScale {
  if (/^#([0-9a-f]{2})\1\1$/i.test(base)) {
    return resolvedMode === 'dark'
      ? {
          base,
          hover: '#ffffff',
          active: '#d4d4d4',
          soft: '#333333',
          border: '#525252',
          onSoft: '#ededed',
          muted: '#b3b3b3'
        }
      : {
          base,
          hover: '#333333',
          active: '#000000',
          soft: '#ebebeb',
          border: '#d4d4d4',
          onSoft: '#171717',
          muted: '#5c5c5c'
        };
  }
  const softAlpha = resolvedMode === 'dark' ? 0.18 : 0.1;
  const borderAlpha = resolvedMode === 'dark' ? 0.32 : 0.22;
  const hover =
    resolvedMode === 'dark'
      ? `color-mix(in srgb, ${base} 72%, ${surface.textHeading})`
      : `color-mix(in srgb, ${base} 82%, #000000)`;
  const active =
    resolvedMode === 'dark'
      ? `color-mix(in srgb, ${base} 58%, ${surface.textHeading})`
      : `color-mix(in srgb, ${base} 70%, #000000)`;
  const soft = `color-mix(in srgb, ${base} ${Math.round(softAlpha * 100)}%, ${surface.bgContainer})`;
  const border = hexToRgba(base, borderAlpha);
  const onSoft =
    resolvedMode === 'dark'
      ? `color-mix(in srgb, ${base} 60%, ${surface.textHeading})`
      : `color-mix(in srgb, ${base} 88%, #000000)`;
  const muted =
    resolvedMode === 'dark'
      ? `color-mix(in srgb, ${base} 55%, ${surface.textSecondary})`
      : `color-mix(in srgb, ${base} 62%, ${surface.textSecondary})`;

  return {
    base,
    hover,
    active,
    soft,
    border,
    onSoft,
    muted
  };
}

/**
 * Preferred admin entry: built-in theme package + resolved mode.
 * Legacy employee entry still accepts a ThemePalette and uses default surfaces.
 */
export function createThemeCssVars(
  packageOrPalette: ThemePackageId | ThemePalette | string,
  resolvedMode: ResolvedThemeMode
): ThemeCssVars {
  if (typeof packageOrPalette === 'string') {
    return createThemePackageCssVars(packageOrPalette, resolvedMode);
  }

  return createThemePaletteCssVars(packageOrPalette, resolvedMode);
}

export function createThemePackageCssVars(
  packageId: string | null | undefined,
  resolvedMode: ResolvedThemeMode
): ThemeCssVars {
  const halfTokens = getThemeHalf(packageId, resolvedMode);
  return buildCssVars(halfTokens.surfaces, halfTokens.semanticBases, resolvedMode);
}

function createThemePaletteCssVars(
  paletteValue: ThemePalette,
  resolvedMode: ResolvedThemeMode
): ThemeCssVars {
  const palette = normalizeThemePalette(paletteValue);
  const surfaces = adminThemeTokens[resolvedMode];
  const bases: ThemeSemanticBases = {
    primary: palette.primary,
    info: palette.info,
    success: palette.success,
    warning: palette.warning,
    error: palette.error,
    model: palette.primary,
    runtime: palette.primary
  };
  return buildCssVars(surfaces, bases, resolvedMode);
}

function buildCssVars(
  surfaces: ThemeSurfaceTokens,
  bases: ThemeSemanticBases,
  resolvedMode: ResolvedThemeMode
): ThemeCssVars {
  // Status error + action danger are platform-fixed; theme packages cannot override them.
  const lockedBases: ThemeSemanticBases = {
    ...bases,
    error: fixedErrorBase[resolvedMode]
  };
  const roles = Object.keys(lockedBases) as ThemeSemanticRole[];
  const scales = Object.fromEntries(
    roles.map((role) => [role, deriveSemanticScale(lockedBases[role], resolvedMode, surfaces)])
  ) as Record<ThemeSemanticRole, ThemeSemanticScale>;
  const dangerScale = deriveSemanticScale(fixedDangerBase[resolvedMode], resolvedMode, surfaces);

  const softAlpha = resolvedMode === 'dark' ? 0.16 : 0.11;
  const accentAlpha = resolvedMode === 'dark' ? 0.2 : 0.13;

  const tlaic: ThemeCssVars = {
    '--tlaic-color-primary': scales.primary.base,
    '--tlaic-color-on-primary': themeForeground(scales.primary.base),
    '--tlaic-color-primary-hover': scales.primary.hover,
    '--tlaic-color-primary-active': scales.primary.active,
    '--tlaic-color-primary-soft': scales.primary.soft,
    '--tlaic-color-primary-border': scales.primary.border,
    '--tlaic-color-primary-on-soft': scales.primary.onSoft,
    '--tlaic-color-primary-muted': scales.primary.muted,
    '--tlaic-color-info': scales.info.base,
    '--tlaic-color-info-hover': scales.info.hover,
    '--tlaic-color-info-active': scales.info.active,
    '--tlaic-color-info-soft': scales.info.soft,
    '--tlaic-color-info-border': scales.info.border,
    '--tlaic-color-info-on-soft': scales.info.onSoft,
    '--tlaic-color-info-muted': scales.info.muted,
    '--tlaic-color-success': scales.success.base,
    '--tlaic-color-success-hover': scales.success.hover,
    '--tlaic-color-success-active': scales.success.active,
    '--tlaic-color-success-soft': scales.success.soft,
    '--tlaic-color-success-border': scales.success.border,
    '--tlaic-color-success-on-soft': scales.success.onSoft,
    '--tlaic-color-success-muted': scales.success.muted,
    '--tlaic-color-warning': scales.warning.base,
    '--tlaic-color-warning-hover': scales.warning.hover,
    '--tlaic-color-warning-active': scales.warning.active,
    '--tlaic-color-warning-soft': scales.warning.soft,
    '--tlaic-color-warning-border': scales.warning.border,
    '--tlaic-color-warning-on-soft': scales.warning.onSoft,
    '--tlaic-color-warning-muted': scales.warning.muted,
    '--tlaic-color-error': scales.error.base,
    '--tlaic-color-error-hover': scales.error.hover,
    '--tlaic-color-error-active': scales.error.active,
    '--tlaic-color-error-soft': scales.error.soft,
    '--tlaic-color-error-border': scales.error.border,
    '--tlaic-color-error-on-soft': scales.error.onSoft,
    '--tlaic-color-error-muted': scales.error.muted,
    '--tlaic-color-danger': dangerScale.base,
    '--tlaic-color-danger-hover': dangerScale.hover,
    '--tlaic-color-danger-active': dangerScale.active,
    '--tlaic-color-danger-soft': dangerScale.soft,
    '--tlaic-color-danger-border': dangerScale.border,
    '--tlaic-color-danger-on-soft': dangerScale.onSoft,
    '--tlaic-color-danger-muted': dangerScale.muted,
    '--tlaic-color-model': scales.model.base,
    '--tlaic-color-model-hover': scales.model.hover,
    '--tlaic-color-model-active': scales.model.active,
    '--tlaic-color-model-soft': scales.model.soft,
    '--tlaic-color-model-border': scales.model.border,
    '--tlaic-color-model-on-soft': scales.model.onSoft,
    '--tlaic-color-model-muted': scales.model.muted,
    '--tlaic-color-runtime': scales.runtime.base,
    '--tlaic-color-runtime-hover': scales.runtime.hover,
    '--tlaic-color-runtime-active': scales.runtime.active,
    '--tlaic-color-runtime-soft': scales.runtime.soft,
    '--tlaic-color-runtime-border': scales.runtime.border,
    '--tlaic-color-runtime-on-soft': scales.runtime.onSoft,
    '--tlaic-color-runtime-muted': scales.runtime.muted,
    '--tlaic-color-bg-layout': surfaces.bgLayout,
    '--tlaic-color-bg-container': surfaces.bgContainer,
    '--tlaic-color-bg-elevated': surfaces.bgElevated,
    '--tlaic-color-bg-fill': surfaces.bgFill,
    '--tlaic-color-text-heading': surfaces.textHeading,
    '--tlaic-color-text-body': surfaces.textBody,
    '--tlaic-color-text-secondary': surfaces.textSecondary,
    '--tlaic-color-text-tertiary': surfaces.textTertiary,
    '--tlaic-color-border': surfaces.border,
    '--tlaic-color-split': surfaces.split,
    '--tlaic-shadow-card': surfaces.shadowCard,
    '--tlaic-shadow-popup': surfaces.shadowPopup,
    '--tlaic-shadow-modal': surfaces.shadowModal,
    '--tlaic-radius-card': '8px',
    '--tlaic-radius-control': '8px'
  };

  const adminMirror: ThemeCssVars = {
    '--admin-color-primary': tlaic['--tlaic-color-primary'],
    '--admin-color-primary-hover': tlaic['--tlaic-color-primary-hover'],
    '--admin-color-primary-muted': tlaic['--tlaic-color-primary-muted'],
    '--admin-color-primary-border': tlaic['--tlaic-color-primary-border'],
    '--admin-color-primary-soft': tlaic['--tlaic-color-primary-soft'],
    '--admin-color-primary-on-soft': tlaic['--tlaic-color-primary-on-soft'],
    '--admin-color-info': tlaic['--tlaic-color-info'],
    '--admin-color-info-on-soft': tlaic['--tlaic-color-info-on-soft'],
    '--admin-color-success': tlaic['--tlaic-color-success'],
    '--admin-color-success-on-soft': tlaic['--tlaic-color-success-on-soft'],
    '--admin-color-warning': tlaic['--tlaic-color-warning'],
    '--admin-color-warning-on-soft': tlaic['--tlaic-color-warning-on-soft'],
    '--admin-color-error': tlaic['--tlaic-color-error'],
    '--admin-color-error-on-soft': tlaic['--tlaic-color-error-on-soft'],
    '--admin-color-danger': tlaic['--tlaic-color-danger'],
    '--admin-color-danger-hover': tlaic['--tlaic-color-danger-hover'],
    '--admin-color-danger-on-soft': tlaic['--tlaic-color-danger-on-soft'],
    '--admin-color-danger-soft': tlaic['--tlaic-color-danger-soft'],
    '--admin-color-model': tlaic['--tlaic-color-model'],
    '--admin-color-model-on-soft': tlaic['--tlaic-color-model-on-soft'],
    '--admin-color-runtime': tlaic['--tlaic-color-runtime'],
    '--admin-color-runtime-on-soft': tlaic['--tlaic-color-runtime-on-soft'],
    '--admin-color-bg-layout': tlaic['--tlaic-color-bg-layout'],
    '--admin-color-bg-container': tlaic['--tlaic-color-bg-container'],
    '--admin-color-bg-elevated': tlaic['--tlaic-color-bg-elevated'],
    '--admin-color-bg-fill': tlaic['--tlaic-color-bg-fill'],
    '--admin-color-text-heading': tlaic['--tlaic-color-text-heading'],
    '--admin-color-text-body': tlaic['--tlaic-color-text-body'],
    '--admin-color-text-secondary': tlaic['--tlaic-color-text-secondary'],
    '--admin-color-text-tertiary': tlaic['--tlaic-color-text-tertiary'],
    '--admin-color-border': tlaic['--tlaic-color-border'],
    '--admin-color-split': tlaic['--tlaic-color-split'],
    '--admin-shadow-card': tlaic['--tlaic-shadow-card'],
    '--admin-shadow-popup': tlaic['--tlaic-shadow-popup'],
    '--admin-shadow-modal': tlaic['--tlaic-shadow-modal'],
    '--admin-radius-card': tlaic['--tlaic-radius-card'],
    '--admin-radius-control': tlaic['--tlaic-radius-control'],
    '--admin-color-success-soft': tlaic['--tlaic-color-success-soft'],
    '--admin-color-warning-soft': tlaic['--tlaic-color-warning-soft'],
    '--admin-color-error-soft': tlaic['--tlaic-color-error-soft'],
    '--admin-color-info-soft': tlaic['--tlaic-color-info-soft'],
    '--admin-color-model-soft': tlaic['--tlaic-color-model-soft'],
    '--admin-color-runtime-soft': tlaic['--tlaic-color-runtime-soft']
  };

  return {
    ...tlaic,
    ...adminMirror,
    '--keeco-shadow-popup': surfaces.shadowPopup,
    '--keeco-shadow-modal': surfaces.shadowModal,
    '--aurora-accent-primary': scales.primary.base,
    '--aurora-accent-info': scales.info.base,
    '--aurora-status-success': scales.success.base,
    '--aurora-status-warning': scales.warning.base,
    '--aurora-status-error': scales.error.base,
    '--aurora-status-danger': dangerScale.base,
    '--aurora-accent': scales.info.base,
    '--aurora-accent-strong': scales.primary.base,
    '--aurora-accent-mint': scales.success.base,
    '--aurora-soft': hexToRgba(scales.info.base, softAlpha),
    '--aurora-accent-soft': hexToRgba(scales.primary.base, accentAlpha)
  };
}

function parseThemePalette(value: unknown): Partial<ThemePalette> | null {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return isPlainRecord(parsed) ? (parsed as Partial<ThemePalette>) : null;
    } catch {
      return null;
    }
  }

  return isPlainRecord(value) ? (value as Partial<ThemePalette>) : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeHexColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)
    ? value.toLowerCase()
    : fallback;
}

function hexToRgba(hex: string, alpha: number): string {
  const normalized = normalizeHexColor(hex, defaultThemePalette.primary).slice(1);
  const digits =
    normalized.length === 3
      ? normalized
          .split('')
          .map((digit) => `${digit}${digit}`)
          .join('')
      : normalized;
  const intValue = Number.parseInt(digits, 16);
  const red = (intValue >> 16) & 255;
  const green = (intValue >> 8) & 255;
  const blue = intValue & 255;

  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/** Choose readable ink for solid accents, including light accents in dark mode. */
export function themeForeground(background: string): string {
  const hex = normalizeCustomThemeColor(background).slice(1);
  const channels = [0, 2, 4].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return luminance > 0.179 ? '#000000' : '#ffffff';
}
