import { Form, Switch, Typography } from 'antd';
import type { ReactNode } from 'react';

const { Text } = Typography;

export interface RuntimeConfigSectionProps {
  disabled?: boolean;
  showA2A?: boolean;
  /** When true, sandbox stays on and the switch cannot be turned off. */
  sandboxLocked?: boolean;
  /** Additional runtime rows owned by the caller (e.g. sandbox workspace entry). */
  children?: ReactNode;
}

export function RuntimeConfigSection({
  disabled,
  showA2A = false,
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
            {sandboxLocked
              ? '沙箱包固定开启'
              : '要求运行环境支持沙箱；可用性在调试和发布时校验，网络权限仍单独受控'}
          </Text>
        </div>
        <Form.Item name="sandbox" valuePropName="checked" className="agent-runtime-sandbox-item">
          <Switch
            aria-label="沙箱安全运行"
            disabled={disabled || sandboxLocked}
            checkedChildren="开"
            unCheckedChildren="关"
          />
        </Form.Item>
      </div>

      {showA2A ? (
        <div className="agent-runtime-row">
          <div className="agent-runtime-row-copy">
            <strong>A2A 智能体协作</strong>
            <Text type="secondary">
              草稿开关：保存后仅更新草稿，随下一次发布的正式版本生效；调用方仍需通过身份与权限校验。
            </Text>
            <Text type="secondary">
              生效状态：已发布的 A2A 能力可随时在「A2A 设置」中即时停用或恢复——停用立刻阻止发现和新调用，进行中的任务保持原绑定继续执行。
            </Text>
          </div>
          <Form.Item name="a2a" valuePropName="checked" className="agent-runtime-sandbox-item">
            <Switch
              aria-label="允许 A2A 发现与调用"
              disabled={disabled}
              checkedChildren="开"
              unCheckedChildren="关"
            />
          </Form.Item>
        </div>
      ) : null}
      {children}
    </section>
  );
}
