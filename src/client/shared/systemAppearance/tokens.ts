import type { ThemeConfig } from 'antd';
import type { OsStyle } from './preferences';

export interface SystemAppearanceTokens {
  cardRadius: number;
  controlRadius: number;
  popupRadius: number;
  itemRadius: number;
  controlHeight: number;
  cardPadding: number;
  shadow: string;
  blur: number;
  surfaceOpacity: number;
}

/** Geometry/material is independent of the user's color, font and light/dark preferences. */
export const systemAppearanceTokens: Record<OsStyle, SystemAppearanceTokens> = {
  web: {
    cardRadius: 12,
    controlRadius: 8,
    popupRadius: 12,
    itemRadius: 6,
    controlHeight: 36,
    cardPadding: 20,
    shadow: '0 2px 12px rgb(24 40 70 / 5%)',
    blur: 0,
    surfaceOpacity: 100
  },
  windows: {
    cardRadius: 8,
    controlRadius: 4,
    popupRadius: 8,
    itemRadius: 4,
    controlHeight: 36,
    cardPadding: 20,
    shadow: '0 2px 8px rgb(24 40 70 / 7%), 0 1px 2px rgb(24 40 70 / 5%)',
    blur: 16,
    surfaceOpacity: 94
  },
  macos: {
    cardRadius: 14,
    controlRadius: 7,
    popupRadius: 14,
    itemRadius: 7,
    controlHeight: 36,
    cardPadding: 20,
    shadow: '0 8px 28px rgb(24 40 70 / 9%), 0 1px 3px rgb(24 40 70 / 5%)',
    blur: 24,
    surfaceOpacity: 88
  },
  android: {
    cardRadius: 24,
    controlRadius: 20,
    popupRadius: 28,
    itemRadius: 16,
    controlHeight: 44,
    cardPadding: 20,
    shadow: '0 2px 6px rgb(24 40 70 / 5%)',
    blur: 0,
    surfaceOpacity: 100
  },
  ios: {
    cardRadius: 22,
    controlRadius: 12,
    popupRadius: 24,
    itemRadius: 11,
    controlHeight: 44,
    cardPadding: 18,
    shadow: '0 3px 16px rgb(24 40 70 / 5%)',
    blur: 22,
    surfaceOpacity: 94
  }
};

export function createSystemAppearanceTheme(style: OsStyle): ThemeConfig {
  const t = systemAppearanceTokens[style];
  return {
    token: {
      borderRadius: t.controlRadius,
      borderRadiusLG: t.cardRadius,
      borderRadiusSM: Math.min(t.controlRadius, 6),
      controlHeight: t.controlHeight,
      controlHeightLG: t.controlHeight + 8,
      controlHeightSM: t.controlHeight - 4
    },
    components: {
      Card: { borderRadiusLG: t.cardRadius, bodyPadding: t.cardPadding },
      Button: {
        borderRadius: t.controlRadius,
        borderRadiusLG: t.controlRadius,
        controlHeight: t.controlHeight
      },
      Input: { borderRadius: t.controlRadius, controlHeight: t.controlHeight },
      InputNumber: { borderRadius: t.controlRadius, controlHeight: t.controlHeight },
      Select: {
        borderRadius: t.controlRadius,
        borderRadiusLG: t.popupRadius,
        controlHeight: t.controlHeight,
        optionSelectedFontWeight: 600
      },
      DatePicker: {
        borderRadius: t.controlRadius,
        borderRadiusLG: t.popupRadius,
        controlHeight: t.controlHeight
      },
      Modal: { borderRadiusLG: t.popupRadius },
      Drawer: { footerPaddingBlock: t.cardPadding },
      Popover: { borderRadiusLG: t.popupRadius },
      Dropdown: {
        borderRadiusLG: t.popupRadius,
        borderRadiusSM: t.itemRadius,
        controlItemBgHover: 'var(--tlaic-color-primary-soft)'
      },
      Menu: {
        itemBorderRadius: t.itemRadius,
        subMenuItemBorderRadius: t.itemRadius,
        itemHeight: Math.max(t.controlHeight, 40)
      },
      Table: {
        headerBorderRadius: t.cardRadius,
        cellPaddingBlock: style === 'ios' || style === 'android' ? 16 : 12
      },
      Segmented: {
        borderRadius: t.controlRadius,
        borderRadiusSM: t.itemRadius,
        controlHeight: t.controlHeight
      },
      Tabs: { cardPadding: style === 'ios' || style === 'android' ? '12px 18px' : '8px 16px' }
    }
  };
}

/** Retain each application's semantic colors while applying shared platform geometry. */
export function mergeSystemComponents(
  components: ThemeConfig['components'],
  style: OsStyle
): ThemeConfig['components'] {
  const result = { ...components };
  const system = createSystemAppearanceTheme(style).components ?? {};
  for (const key of Object.keys(system) as (keyof NonNullable<ThemeConfig['components']>)[]) {
    Object.assign(result, { [key]: { ...result[key], ...system[key] } });
  }
  return result;
}
