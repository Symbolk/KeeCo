import './PickerControls.css';
import { ConfigProvider, type ConfigProviderProps } from 'antd';
import { createSystemAppearanceTheme, mergeSystemComponents } from './systemAppearanceTheme';
import type { OsStyle } from '../../shared/systemAppearance/preferences';

export interface ComponentsProviderProps extends ConfigProviderProps {
  density?: 'comfortable' | 'compact';
  appearance?: OsStyle;
}
/** Palette and typography come from the host; control states belong to this library. */
export function ComponentsProvider({
  theme,
  button,
  density = 'comfortable',
  appearance,
  ...props
}: ComponentsProviderProps) {
  const compact = density === 'compact';
  const geometry = appearance ? createSystemAppearanceTheme(appearance) : undefined;
  const controls = {
    controlHeight: compact ? 32 : 38,
    controlHeightSM: 28,
    controlHeightLG: 40,
    borderRadius: 8,
    borderRadiusSM: 6,
    borderRadiusLG: 8,
    ...geometry?.token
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
        token: { ...theme?.token, ...controls },
        components: {
          ...mergeSystemComponents(
            {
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
              }
            },
            appearance ?? 'web'
          ),
          Input: fields,
          InputNumber: fields,
          Select: { ...controls, activeOutlineColor: focus },
          TreeSelect: { ...controls, controlOutline: focus },
          Cascader: controls,
          DatePicker: fields,
          Mentions: fields,
          Button: {
            ...controls,
            fontWeight: 600,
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
