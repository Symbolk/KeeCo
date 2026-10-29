import type { ProLayoutProps } from '@keeco/components/advanced/ProControls';
import {
  deriveSemanticScale,
  getThemeHalf,
  getCustomThemeHalf,
  defaultCustomThemeColor,
  type ResolvedThemeMode,
  type ThemeSelectionId
} from '@keeco/shared/theme';

export const PRO_LAYOUT_HEADER_HEIGHT = 64;
export const PRO_LAYOUT_SIDER_WIDTH = 208;

type ProLayoutToken = NonNullable<ProLayoutProps['token']>;

/**
 * Map KeeCo theme packages → Ant Design ProLayout design tokens.
 * Uses concrete colors (not CSS vars) so Pro's cssinjs layout styles resolve reliably.
 */
export function createAdminProLayoutToken(
  packageId: ThemeSelectionId,
  resolvedMode: ResolvedThemeMode,
  customColor = defaultCustomThemeColor
): ProLayoutToken {
  const { surfaces, semanticBases } = packageId === 'custom'
    ? getCustomThemeHalf(customColor, resolvedMode)
    : getThemeHalf(packageId, resolvedMode);
  const primary = deriveSemanticScale(semanticBases.primary, resolvedMode, surfaces);

  return {
    bgLayout: surfaces.bgContainer,
    colorPrimary: primary.base,
    header: {
      colorBgHeader: surfaces.bgContainer,
      colorBgScrollHeader: surfaces.bgContainer,
      colorHeaderTitle: surfaces.textHeading,
      colorTextMenu: surfaces.textBody,
      colorTextMenuSecondary: surfaces.textSecondary,
      colorTextMenuActive: primary.base,
      colorTextMenuSelected: primary.onSoft,
      colorBgMenuItemHover: surfaces.bgFill,
      colorBgMenuItemSelected: primary.soft,
      colorBgMenuElevated: surfaces.bgElevated,
      colorBgRightActionsItemHover: surfaces.bgFill,
      colorTextRightActionsItem: surfaces.textSecondary,
      heightLayoutHeader: PRO_LAYOUT_HEADER_HEIGHT
    },
    sider: {
      colorMenuBackground: surfaces.bgContainer,
      colorMenuItemDivider: surfaces.split,
      colorTextMenu: surfaces.textBody,
      colorTextMenuSecondary: surfaces.textSecondary,
      // Match ConfigProvider Menu itemSelectedColor (primary-on-soft on soft bg)
      colorTextMenuSelected: primary.onSoft,
      colorTextMenuActive: primary.onSoft,
      colorTextMenuItemHover: surfaces.textHeading,
      colorTextSubMenuSelected: primary.onSoft,
      colorTextMenuTitle: surfaces.textHeading,
      colorBgMenuItemHover: surfaces.bgFill,
      colorBgMenuItemActive: primary.soft,
      colorBgMenuItemSelected: primary.soft,
      colorBgMenuItemCollapsedElevated: surfaces.bgElevated,
      colorBgCollapsedButton: surfaces.bgContainer,
      colorTextCollapsedButton: surfaces.textSecondary,
      colorTextCollapsedButtonHover: primary.base
    },
    pageContainer: {
      // Shell `.admin-pro-layout-content` owns the page gutter. Keep these at 0
      // so Pro cssinjs does not stack a second 16px frame around every page.
      colorBgPageContainer: 'transparent',
      colorBgPageContainerFixed: 'transparent',
      paddingBlockPageContainerContent: 0,
      paddingInlinePageContainerContent: 0
    }
  };
}
