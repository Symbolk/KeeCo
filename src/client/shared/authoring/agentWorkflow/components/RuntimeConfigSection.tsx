import { Form, Switch, Typography } from 'antd';
import type { ReactNode } from 'react';

const { Text } = Typography;

export interface RuntimeConfigSectionProps {
  disabled?: boolean;
  /** When true, sandbox stays on and the switch cannot be turned off. */
  sandboxLocked?: boolean;
  /** Additional runtime rows owned by the caller (e.g. sandbox workspace entry). */
  children?: ReactNode;
}

export function RuntimeConfigSection({
  disabled,
  sandboxLocked,
  children
}: RuntimeConfigSectionProps) {
  return (
    <section className="agent-runtime-config" aria-label="运行配置">
      <header className="agent-runtime-config-header">
        <Text strong>运行配置</Text>
      </header>

      <div className="agent-runtime-row">
        <div className="agent-runtime-row-copy">
          <strong>沙箱安全运行</strong>
          <Text type="secondary">
            {sandboxLocked ? '沙箱包固定开启' : '在隔离沙箱中执行，降低越权与外联风险'}
          </Text>
        </div>
        <Form.Item name="sandbox" valuePropName="checked" className="agent-runtime-sandbox-item">
          <Switch
            disabled={disabled || sandboxLocked}
            checkedChildren="开"
            unCheckedChildren="关"
          />
        </Form.Item>
      </div>

      {children}
    </section>
  );
}
