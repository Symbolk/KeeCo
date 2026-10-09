import { App, ConfigProvider, theme as antdTheme } from 'antd';
import { useMemo, type ReactNode } from 'react';
import { collaborationExperienceTheme } from './collaborationExperienceTheme';

export function CollaborationThemeProvider({
  children,
  enabled = true
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const { token } = antdTheme.useToken();
  const collaborationTheme = useMemo(
    () => ({
      ...collaborationExperienceTheme,
      token: {
        ...collaborationExperienceTheme.token,
        // Inherit seed colors from the app. Feeding resolved colors back into
        // darkAlgorithm would darken them a second time in this nested provider.
        colorPrimaryHover: token.colorPrimaryHover,
        colorPrimaryBg: token.colorPrimaryBg,
        colorLink: token.colorLink,
        colorText: token.colorText,
        colorTextHeading: token.colorTextHeading,
        colorTextSecondary: token.colorTextSecondary,
        colorTextDescription: token.colorTextDescription,
        colorTextTertiary: token.colorTextTertiary,
        colorTextPlaceholder: token.colorTextPlaceholder,
        colorBorder: token.colorBorder,
        colorBorderSecondary: token.colorBorderSecondary,
        colorSplit: token.colorSplit,
        colorBgLayout: token.colorBgLayout,
        colorBgContainer: token.colorBgContainer,
        colorBgElevated: token.colorBgElevated,
        colorFillQuaternary: token.colorFillQuaternary,
        colorBgMask: token.colorBgMask
      },
      components: {
        ...collaborationExperienceTheme.components,
        Button: {
          ...collaborationExperienceTheme.components?.Button,
          defaultColor: token.colorText,
          defaultBg: token.colorBgContainer,
          defaultBorderColor: token.colorBorder,
          defaultHoverBg: token.colorPrimaryBg,
          defaultHoverColor: token.colorPrimary,
          defaultHoverBorderColor: token.colorPrimary
        },
        Input: {
          activeBorderColor: token.colorPrimary,
          hoverBorderColor: token.colorPrimary,
          activeShadow: `0 0 0 3px ${token.colorPrimaryBg}`
        },
        Select: {
          activeBorderColor: token.colorPrimary,
          hoverBorderColor: token.colorPrimary,
          optionSelectedBg: token.colorPrimaryBg,
          optionSelectedColor: token.colorPrimaryHover
        },
        Tabs: {
          itemSelectedColor: token.colorPrimary,
          itemHoverColor: token.colorPrimaryHover,
          inkBarColor: token.colorPrimary
        }
      }
    }),
    [token]
  );

  return (
    <ConfigProvider theme={enabled ? collaborationTheme : undefined}>
      <App component={false}>{children}</App>
    </ConfigProvider>
  );
}
