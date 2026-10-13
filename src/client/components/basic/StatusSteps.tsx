import { ConfigProvider, Steps, theme, type StepsProps } from 'antd';
export interface StatusStepsProps extends StepsProps {
  tone?: 'default' | 'warning' | 'error' | 'success';
}
/** Workflow status colors are semantic, without page-specific nth-child selectors. */
export function StatusSteps({ tone = 'default', ...props }: StatusStepsProps) {
  const { token } = theme.useToken();
  return (
    <ConfigProvider
      theme={{
        components: {
          Steps:
            tone === 'warning'
              ? {
                  colorError: token.colorWarning,
                  colorErrorBg: token.colorWarningBg,
                  colorErrorBorder: token.colorWarningBorder
                }
              : {}
        }
      }}
    >
      <Steps {...props} data-tone={tone} />
    </ConfigProvider>
  );
}
