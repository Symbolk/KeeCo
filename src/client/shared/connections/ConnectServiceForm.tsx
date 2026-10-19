import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Input, Space, Typography, PrimaryActionButton } from '@keeco/components/basic';
import { apiCommand } from '@keeco/shared/api';

/** One credential form shared by account management and agent configuration. */
export function ConnectServiceForm({
  disabled,
  onConnected
}: {
  disabled?: boolean | undefined;
  onConnected: () => unknown | Promise<unknown>;
}) {
  const client = useQueryClient();
  const [label, setLabel] = useState('');
  const [audience, setAudience] = useState('');
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();
  async function connect() {
    if (connecting || !label.trim() || !audience.trim() || !token) return;
    setConnecting(true);
    setError(undefined);
    try {
      await apiCommand('/api/v1/connections', {
        connectorId: 'http-request',
        visibility: 'personal',
        account: {
          accountLabel: label.trim(),
          audience: audience.trim(),
          accessToken: token,
          operations: ['get']
        }
      });
      setToken('');
      await Promise.all([
        client.invalidateQueries({ queryKey: ['connections-view'] }),
        client.invalidateQueries({ queryKey: ['agent-connector-accounts'] })
      ]);
      await onConnected();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '连接失败，请检查服务地址和凭据。');
    } finally {
      setConnecting(false);
    }
  }
  return (
    <section>
      <h3>连接 HTTPS 服务</h3>
      <p>凭据仅用于指定服务地址。新账号默认授予 GET 读取权限。</p>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Input
          aria-label="账号名称"
          placeholder="账号名称"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          disabled={connecting}
        />
        <Input
          aria-label="服务地址"
          name="connector-service-origin"
          autoComplete="url"
          placeholder="https://api.example.com"
          value={audience}
          onChange={(event) => setAudience(event.target.value)}
          disabled={connecting}
        />
        <Input.Password
          aria-label="访问令牌"
          name="connector-access-token"
          placeholder="访问令牌"
          autoComplete="new-password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          disabled={connecting}
        />
        {error ? (
          <Typography.Text type="danger" role="alert">
            {error}
          </Typography.Text>
        ) : null}
        <PrimaryActionButton
          loading={connecting}
          disabled={disabled || !label.trim() || !audience.trim() || !token}
          onClick={() => void connect()}
        >
          连接账号
        </PrimaryActionButton>
      </Space>
    </section>
  );
}
