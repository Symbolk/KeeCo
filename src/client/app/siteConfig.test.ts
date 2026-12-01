import { describe, expect, it } from 'vitest';
import {
  createThemeCssVars,
  defaultThemePackageId,
  themePackagePalette
} from '@keeco/shared/theme';
import {
  createAppChromeStyle,
  appDarkSiteStyle,
  appSiteStyle,
  appThemePalette,
  resolveAppThemePalette
} from './siteConfig';

const lavenderWash = /#f7f4fb|#faf8fc|#0c0a14|#15122a|#1e1a32/i;

describe('app chrome surfaces', () => {
  it('keeps the black default independent of website branding in both modes', () => {
    for (const mode of ['light', 'dark'] as const) {
      const palette = resolveAppThemePalette(defaultThemePackageId, '#3264d6', mode, '#3264D6');
      expect(palette.primary).toBe(mode === 'light' ? '#171717' : '#ededed');
      expect(palette).toEqual(themePackagePalette('black', mode));
      const style = createAppChromeStyle(palette, mode);
      expect(style['--keeco-color-tag']).toBe(mode === 'light' ? '#3d6193' : '#9cb9e2');
    }
  });

  it('keeps a custom selection active in app-level chrome variables', () => {
    const palette = resolveAppThemePalette('custom', '#123456', 'light');

    expect(palette.primary).toBe('#123456');
    expect(createAppChromeStyle(palette, 'light')['--app-primary']).toBe('#123456');
  });

  it('applies a saved website theme color to the legacy blue package', () => {
    const saved = resolveAppThemePalette('default', '#3264d6', 'light', '#aa3311');
    const unchanged = resolveAppThemePalette('default', '#3264d6', 'light', '#3264D6');
    const custom = resolveAppThemePalette('custom', '#123456', 'light', '#aa3311');
    const chosen = resolveAppThemePalette('amber', '#3264d6', 'light', '#aa3311');

    expect(saved.primary).toBe('#aa3311');
    expect(saved.info).toBe('#aa3311');
    expect(unchanged.primary).toBe(themePackagePalette('default', 'light').primary);
    expect(custom.primary).toBe('#123456');
    expect(chosen.primary).toBe(themePackagePalette('amber', 'light').primary);
  });

  it('keeps sidebar and page backgrounds white instead of the shared lavender wash', () => {
    expect(appSiteStyle['--app-bg']).toBe('#ffffff');
    expect(appSiteStyle['--app-surface']).toBe('#ffffff');
    expect(appSiteStyle['--keeco-color-bg-layout']).toBe('#ffffff');
    expect(appSiteStyle['--admin-color-bg-layout']).toBe('#ffffff');
    expect(appSiteStyle['--aurora-soft']).toBe('#f7f7f7');
    expect(JSON.stringify(appSiteStyle)).not.toMatch(lavenderWash);
  });

  it('shares neutral layout tokens with the management surfaces', () => {
    const shared = createThemeCssVars(appThemePalette, 'light');
    expect(shared['--keeco-color-bg-layout']).not.toMatch(lavenderWash);

    const chrome = createAppChromeStyle(appThemePalette, 'light');
    expect(chrome['--app-bg']).toBe('#ffffff');
    expect(chrome['--keeco-color-bg-layout']).toBe('#ffffff');
    expect(chrome['--admin-color-bg-layout']).toBe('#ffffff');
    expect(chrome['--aurora-soft']).toBe('#f7f7f7');
    expect(chrome['--aurora-soft']).not.toMatch(/124,\s*58,\s*237/);
  });

  it('uses neutral surfaces in dark mode', () => {
    const chrome = createAppChromeStyle(appThemePalette, 'dark');
    expect(chrome['--app-bg']).toBe(appDarkSiteStyle['--app-bg']);
    expect(chrome['--keeco-color-bg-layout']).toBe('#171717');
    expect(chrome['--keeco-color-bg-container']).toBe('#1c1c1c');
    expect(chrome['--aurora-soft']).toBe('#262626');
    expect(chrome['--app-bg']).not.toMatch(lavenderWash);
    expect(chrome['--keeco-color-bg-layout']).not.toMatch(lavenderWash);
  });

  it('keeps the default chrome accents identical to the hand-tuned app palette', () => {
    const chrome = createAppChromeStyle(appThemePalette, 'light');
    const lower = (value: string) => value.toLowerCase();
    expect(lower(chrome['--app-primary'])).toBe(lower(appSiteStyle['--app-primary']));
    expect(lower(chrome['--aurora-accent-strong'])).toBe(
      lower(appSiteStyle['--aurora-accent-strong'])
    );
  });

  it('recolors chrome accents from the active theme package while surfaces stay app-owned', () => {
    const chrome = createAppChromeStyle(themePackagePalette('forest', 'light'), 'light');
    expect(chrome['--app-primary']).toBe(
      createThemeCssVars('forest', 'light')['--keeco-color-primary']
    );
    expect(chrome['--app-primary']).not.toBe(appSiteStyle['--app-primary']);
    expect(chrome['--app-primary-hover']).toBe(
      createThemeCssVars('forest', 'light')['--keeco-color-primary-hover']
    );
    expect(chrome['--app-bg']).toBe('#ffffff');
    expect(chrome['--keeco-color-bg-layout']).toBe('#ffffff');
  });
});
