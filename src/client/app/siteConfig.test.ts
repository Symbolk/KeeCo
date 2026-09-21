import { describe, expect, it } from 'vitest';
import { createThemeCssVars, themePackagePalette } from '@tlaic/shared/theme';
import {
  createAppChromeStyle,
  appDarkSiteStyle,
  appSiteStyle,
  appThemePalette,
  resolveAppThemePalette
} from './siteConfig';

const lavenderWash = /#f7f4fb|#faf8fc|#0c0a14|#15122a|#1e1a32/i;

describe('app chrome surfaces', () => {
  it('keeps a custom selection active in app-level chrome variables', () => {
    const palette = resolveAppThemePalette('custom', '#123456', 'light');

    expect(palette.primary).toBe('#123456');
    expect(createAppChromeStyle(palette, 'light')['--app-primary']).toBe('#123456');
  });

  it('keeps sidebar and page backgrounds white instead of the shared lavender wash', () => {
    expect(appSiteStyle['--app-bg']).toBe('#FFFFFF');
    expect(appSiteStyle['--app-surface']).toBe('#FFFFFF');
    expect(appSiteStyle['--tlaic-color-bg-layout']).toBe('#FFFFFF');
    expect(appSiteStyle['--admin-color-bg-layout']).toBe('#FFFFFF');
    expect(appSiteStyle['--aurora-soft']).toBe('#F8FAFC');
    expect(JSON.stringify(appSiteStyle)).not.toMatch(lavenderWash);
  });

  it('overrides shared theme layout tokens so the app root stays neutral', () => {
    const shared = createThemeCssVars(appThemePalette, 'light');
    expect(shared['--tlaic-color-bg-layout']).toMatch(lavenderWash);

    const chrome = createAppChromeStyle(appThemePalette, 'light');
    expect(chrome['--app-bg']).toBe('#FFFFFF');
    expect(chrome['--tlaic-color-bg-layout']).toBe('#FFFFFF');
    expect(chrome['--admin-color-bg-layout']).toBe('#FFFFFF');
    expect(chrome['--aurora-soft']).toBe('#F8FAFC');
    expect(chrome['--aurora-soft']).not.toMatch(/124,\s*58,\s*237/);
  });

  it('uses slate surfaces in dark mode instead of purple-black chrome', () => {
    const chrome = createAppChromeStyle(appThemePalette, 'dark');
    expect(chrome['--app-bg']).toBe(appDarkSiteStyle['--app-bg']);
    expect(chrome['--tlaic-color-bg-layout']).toBe('#0F172A');
    expect(chrome['--tlaic-color-bg-container']).toBe('#111827');
    expect(chrome['--aurora-soft']).toBe('rgba(148, 163, 184, 0.12)');
    expect(chrome['--app-bg']).not.toMatch(lavenderWash);
    expect(chrome['--tlaic-color-bg-layout']).not.toMatch(lavenderWash);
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
    const chrome = createAppChromeStyle(themePackagePalette('deepsea', 'light'), 'light');
    expect(chrome['--app-primary']).toBe(
      createThemeCssVars('deepsea', 'light')['--tlaic-color-primary']
    );
    expect(chrome['--app-primary']).not.toBe(appSiteStyle['--app-primary']);
    expect(chrome['--app-primary-hover']).toBe(
      createThemeCssVars('deepsea', 'light')['--tlaic-color-primary-hover']
    );
    expect(chrome['--app-bg']).toBe('#FFFFFF');
    expect(chrome['--tlaic-color-bg-layout']).toBe('#FFFFFF');
  });
});
