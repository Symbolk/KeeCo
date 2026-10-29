import { readStyles } from '../../shared/test/readStyles';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deriveSemanticScale,
  getThemeHalf,
  themePackageIds,
  themePackagePalette
} from '@keeco/shared/theme';
import { createAdminProLayoutToken, PRO_LAYOUT_HEADER_HEIGHT } from './proLayoutTheme';

const layoutStyles = readStyles(resolve(__dirname, 'AdminProLayout.css'));
const adminAppSource = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');

describe('createAdminProLayoutToken', () => {
  it.each(['light', 'dark'] as const)('uses the saved custom accent for navigation in %s mode', (mode) => {
    const token = createAdminProLayoutToken('custom', mode, '#7c3aed');
    expect(token.colorPrimary).toBe('#7c3aed');
    expect(token.header?.colorTextMenuActive).toBe('#7c3aed');
    expect(token.sider?.colorTextCollapsedButtonHover).toBe('#7c3aed');
  });

  it('maps the default theme package into ProLayout header/sider tokens', () => {
    const token = createAdminProLayoutToken('default', 'light');

    expect(token.bgLayout).toBe('#ffffff');
    expect(token.colorPrimary).toBe('#3264d6');
    expect(token.header?.heightLayoutHeader).toBe(PRO_LAYOUT_HEADER_HEIGHT);
    expect(token.header?.colorBgHeader).toBe('#ffffff');
    expect(token.sider?.colorMenuBackground).toBe('#ffffff');
    expect(token.pageContainer?.paddingInlinePageContainerContent).toBe(0);
    expect(token.pageContainer?.paddingBlockPageContainerContent).toBe(0);
    expect(token.pageContainer?.colorBgPageContainer).toBe('transparent');
    expect(token.pageContainer?.colorBgPageContainerFixed).toBe('transparent');
  });

  it('switches surfaces for dark mode', () => {
    const token = createAdminProLayoutToken('default', 'dark');
    const { surfaces } = getThemeHalf('default', 'dark');

    expect(token.header?.colorBgHeader).not.toBe('#ffffff');
    expect(token.bgLayout).toBe(surfaces.bgContainer);
    expect(token.bgLayout).not.toBe('#ffffff');
    expect(token.sider?.colorMenuBackground).toBe(token.header?.colorBgHeader);
  });

  it.each(themePackageIds)(
    'keeps ProLayout primary aligned with ConfigProvider palette for %s (light+dark)',
    (packageId) => {
      for (const mode of ['light', 'dark'] as const) {
        const token = createAdminProLayoutToken(packageId, mode);
        const palette = themePackagePalette(packageId, mode);
        const { surfaces, semanticBases } = getThemeHalf(packageId, mode);
        const primary = deriveSemanticScale(semanticBases.primary, mode, surfaces);

        expect(token.colorPrimary).toBe(palette.primary);
        expect(token.header?.colorBgHeader).toBe(surfaces.bgContainer);
        expect(token.sider?.colorMenuBackground).toBe(surfaces.bgContainer);
        expect(token.bgLayout).toBe(surfaces.bgContainer);
        expect(token.sider?.colorBgMenuItemSelected).toBe(primary.soft);
        expect(token.sider?.colorTextMenuSelected).toBe(primary.onSoft);
        expect(token.header?.colorTextMenuSelected).toBe(primary.onSoft);
      }
    }
  );

  it('keeps sider menu item height independent of the 32px button controls', () => {
    const providerSource = readFileSync(
      resolve(__dirname, '../../components/basic/ComponentsProvider.tsx'),
      'utf8'
    );
    expect(providerSource).toContain('itemHeight: 40');
    expect(adminAppSource).toContain('ComponentsProvider');
  });

  it('fills platform and tenant wells with the light/dark container surface', () => {
    expect(adminAppSource).toMatch(/colorBgLayout:\s*adminTokens\.bgContainer/);
    expect(layoutStyles).toMatch(
      /\.admin-pro-layout-root \{[\s\S]*?background:\s*var\(--admin-color-bg-container/
    );
    expect(layoutStyles).not.toMatch(
      /\.admin-pro-layout-content \{[\s\S]*?background:\s*var\(--admin-color-bg-layout/
    );
  });
});
