import './PickerControls.css';
import './foundations.css';
import { ConfigProvider, type ConfigProviderProps } from 'antd';
import { themeForeground } from '@keeco/shared/theme';

export interface ComponentsProviderProps extends ConfigProviderProps {
  density?: 'comfortable' | 'compact';
}
/** Palette and typography come from the host; control states belong to this library. */
export function ComponentsProvider({
  theme,
  button,
  density = 'comfortable',
  ...props
}: ComponentsProviderProps) {
  const compact = density === 'compact';
  const typeGrowth = Math.max(0, (theme?.token?.fontSize ?? 14) - 14) * 2;
  const solidInk = theme?.token?.colorPrimary
    ? themeForeground(theme.token.colorPrimary)
    : undefined;
  const controls = {
    controlHeight: (compact ? 32 : 36) + typeGrowth,
    controlHeightSM: 28 + typeGrowth,
    controlHeightLG: 40 + typeGrowth,
    borderRadius: 8,
    borderRadiusSM: 6,
    borderRadiusLG: 8
  };
  const focus = 'color-mix(in srgb, var(--ant-color-primary, #7c3aed) 18%, transparent)';
  const fields = {
    ...controls,
    activeShadow: `0 0 0 2px ${focus}`,
    errorActiveShadow:
      '0 0 0 2px color-mix(in srgb, var(--ant-color-error, #dc2626) 14%, transparent)',
    warningActiveShadow:
      '0 0 0 2px color-mix(in srgb, var(--ant-color-warning, #d97706) 14%, transparent)'
  };
  return (
    <ConfigProvider
      {...props}
      button={{ ...button, color: 'default', variant: 'text' }}
      theme={{
        ...theme,
        token: {
          ...theme?.token,
          ...(solidInk ? { colorTextLightSolid: solidInk } : {}),
          ...controls
        },
        components: {
          ...theme?.components,
          Card: {
            headerBg: theme?.token?.colorBgContainer,
            headerFontSize: Math.max(13, (theme?.token?.fontSize ?? 14) + 1)
          },
          Table: {
            borderColor: theme?.token?.colorSplit,
            headerBg: theme?.token?.colorFillTertiary ?? theme?.token?.colorBgLayout,
            headerColor: theme?.token?.colorText,
            rowSelectedBg: theme?.token?.colorPrimaryBg
          },
          Menu: { ...theme?.components?.Menu, itemHeight: 40 + typeGrowth },
          Radio: { ...theme?.components?.Radio, ...(solidInk ? { colorWhite: solidInk } : {}) },
          Checkbox: {
            ...theme?.components?.Checkbox,
            ...(solidInk ? { colorWhite: solidInk } : {})
          },
          Switch: { ...theme?.components?.Switch, ...(solidInk ? { handleBg: solidInk } : {}) },
          Input: fields,
          InputNumber: fields,
          Select: { ...controls, activeOutlineColor: focus },
          TreeSelect: { ...controls, controlOutline: focus },
          Cascader: controls,
          DatePicker: fields,
          Mentions: fields,
          Button: {
            ...controls,
            fontWeight: 500,
            defaultBg: 'transparent',
            defaultBorderColor: 'transparent',
            primaryShadow: 'none',
            defaultShadow: 'none',
            dangerShadow: 'none'
          }
        }
      }}
    />
  );
}
