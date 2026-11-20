import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Form, Switch, Typography } from '@keeco/components/basic';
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <section className="agent-runtime-config" aria-label={interfaceCopy('运行配置')}>
      <header className="agent-runtime-config-header">
        <Text strong>{interfaceCopy('运行配置')}</Text>
      </header>

      <div className="agent-runtime-row">
        <div className="agent-runtime-row-copy">
          <strong>{interfaceCopy('沙箱安全运行')}</strong>
          <Text type="secondary">
            {sandboxLocked
              ? interfaceCopy('沙箱包固定开启')
              : interfaceCopy('要求运行环境支持沙箱；可用性在调试和发布时校验，网络权限仍单独受控')}
          </Text>
        </div>
        <Form.Item name="sandbox" valuePropName="checked" className="agent-runtime-sandbox-item">
          <Switch
            aria-label={interfaceCopy('沙箱安全运行')}
            disabled={disabled || sandboxLocked}
            checkedChildren="开"
            unCheckedChildren="关"
          />
        </Form.Item>
      </div>

      {showA2A ? (
        <div className="agent-runtime-row">
          <div className="agent-runtime-row-copy">
            <strong>{interfaceCopy('A2A 智能体调用')}</strong>
          </div>
          <Form.Item name="a2a" valuePropName="checked" className="agent-runtime-sandbox-item">
            <Switch
              aria-label={interfaceCopy('允许 A2A 发现与调用')}
              disabled={disabled}
              checkedChildren="开"
              unCheckedChildren="关"
            />
          </Form.Item>
        </div>
      ) : null}
      {showA2A && (
        <Form.Item noStyle shouldUpdate={(previous, next) => previous.a2a !== next.a2a}>
          {({ getFieldValue }) =>
            getFieldValue('a2a') ? (
              <div className="agent-runtime-row">
                <div className="agent-runtime-row-copy">
                  <strong>{interfaceCopy('公开 KeeCo 名片')}</strong>
                  <Text type="secondary">
                    {interfaceCopy('发布并安装后，持链接者可查看能力介绍。调用仍需单独授权。')}
                  </Text>
                </div>
                <Form.Item
                  name="publicCard"
                  valuePropName="checked"
                  className="agent-runtime-sandbox-item"
                >
                  <Switch aria-label={interfaceCopy('公开 KeeCo 名片')} disabled={disabled} />
                </Form.Item>
              </div>
            ) : null
          }
        </Form.Item>
      )}
      {children}
    </section>
  );
}
