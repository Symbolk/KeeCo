import { PrimaryActionButton } from '@keeco/components/basic';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { useAuth } from '@keeco/shared/auth';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  Checkbox,
  Drawer,
  Empty,
  Input,
  Select,
  Space,
  Typography
} from '@keeco/components/basic';
import { Compass, X } from 'lucide-react';
import { apiCommand, apiGet } from '@keeco/shared/api';
import type { AgentSpec } from '@keeco/shared/agent-lifecycle';

interface Account {
  authorizationId: string;
  connectorId: string;
  accountLabel: string;
  status: 'active' | 'expired' | 'revoked';
  grantedOperations: string[];
}
interface Connector {
  connectorId: string;
  title: string;
  operations: { id: string; title: string }[];
}

export function ConnectorConfigRow({
  spec,
  onChange,
  disabled
}: {
  spec: AgentSpec;
  onChange: (spec: AgentSpec) => void;
  disabled?: boolean;
}) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [audience, setAudience] = useState('');
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();
  const bindings = spec.connectorBindings ?? [];
  const accounts = useQuery({
    queryKey: ['agent-connector-accounts', user?.tenantId, user?.id],
    queryFn: () => apiGet<{ authorizations: Account[] }>('/api/v1/connector-authorizations'),
    enabled: open || bindings.length > 0,
    staleTime: 0
  });
  const catalog = useQuery({
    queryKey: ['agent-connector-catalog', user?.tenantId, user?.id],
    queryFn: () => apiGet<{ connectors: Connector[] }>('/api/v1/connectors'),
    enabled: open
  });
  const update = (next: NonNullable<AgentSpec['connectorBindings']>) => {
    const updated = { ...spec };
    if (next.length) updated.connectorBindings = next;
    else delete updated.connectorBindings;
    onChange(updated);
  };
  const close = () => {
    setOpen(false);
    setToken('');
    setError(undefined);
  };
  async function connect() {
    if (connecting || !label.trim() || !audience.trim() || !token) return;
    setConnecting(true);
    setError(undefined);
    try {
      await apiCommand('/api/v1/connector-authorizations', {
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
      await accounts.refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '连接失败，请检查服务地址和凭据。');
    } finally {
      setConnecting(false);
    }
  }
  return (
    <div className="agent-plugin-row">
      <span className="agent-plugin-row-icon" aria-hidden>
        <Compass size={16} />
      </span>
      <div className="agent-plugin-row-copy">
        <strong>连接器</strong>
        <Typography.Text type="secondary">选择外部账号及允许智能体执行的操作</Typography.Text>
        {bindings.map((binding) => {
          const account = accounts.data?.authorizations.find(
            (item) => item.authorizationId === binding.authorizationId
          );
          return (
            <Space key={binding.connectorId} wrap>
              <span>
                {account?.accountLabel ?? binding.connectorId} · {binding.operations.join('、')}
              </span>
              {account && account.status !== 'active' ? (
                <Typography.Text type="danger">授权已失效，请重新选择</Typography.Text>
              ) : null}
              <ConfirmActionButton
                type="text"
                disabled={disabled}
                aria-label={`移除连接器 ${binding.connectorId}`}
                icon={<X size={14} />}
                confirmTitle="从当前配置移除连接器？"
                confirmContent="后续任务将不再使用此连接器，外部账号授权仍保留。"
                onConfirm={() =>
                  update(bindings.filter((item) => item.connectorId !== binding.connectorId))
                }
              />
            </Space>
          );
        })}
        {accounts.error ? (
          <Typography.Text type="danger">账号授权暂时无法读取</Typography.Text>
        ) : null}
      </div>
      <Button type="text" disabled={disabled} onClick={() => setOpen(true)}>
        选择连接器
      </Button>
      <Drawer title="连接器账号" open={open} onClose={close} overlaySize="compact">
        {accounts.isLoading || catalog.isLoading ? <p role="status">正在读取账号…</p> : null}
        {accounts.error || catalog.error ? (
          <p role="alert">
            无法读取连接器，请稍后重试。
            <Button
              type="text"
              onClick={() => {
                void accounts.refetch();
                void catalog.refetch();
              }}
            >
              重试
            </Button>
          </p>
        ) : null}
        {!accounts.isLoading && !accounts.error && !accounts.data?.authorizations.length ? (
          <Empty description="暂无已连接账号" />
        ) : null}
        {(catalog.data?.connectors ?? []).map((connector) => {
          const selected = bindings.find((item) => item.connectorId === connector.connectorId);
          const available = (accounts.data?.authorizations ?? []).filter(
            (item) => item.connectorId === connector.connectorId
          );
          const account = available.find(
            (item) => item.authorizationId === selected?.authorizationId
          );
          return (
            <section key={connector.connectorId} style={{ marginBottom: 24 }}>
              <h3>{connector.title}</h3>
              <Select
                style={{ width: '100%' }}
                aria-label={`${connector.title} 账号`}
                placeholder="选择已授权账号"
                allowClear
                disabled={disabled}
                value={selected?.authorizationId}
                options={available.map((item) => ({
                  value: item.authorizationId,
                  label: `${item.accountLabel}${item.status === 'active' ? '' : '（授权已失效）'}`,
                  disabled: item.status !== 'active'
                }))}
                onChange={(id: string | undefined) => {
                  const next = bindings.filter(
                    (item) => item.connectorId !== connector.connectorId
                  );
                  const chosen = available.find((item) => item.authorizationId === id);
                  if (chosen)
                    next.push({
                      connectorId: connector.connectorId,
                      authorizationId: chosen.authorizationId,
                      operations: [...chosen.grantedOperations]
                    });
                  update(next);
                }}
              />
              {account && selected ? (
                <Checkbox.Group
                  aria-label={`${connector.title} 允许的操作`}
                  value={selected.operations}
                  disabled={disabled || account.status !== 'active'}
                  options={connector.operations
                    .filter((op) => account.grantedOperations.includes(op.id))
                    .map((op) => ({ label: op.title, value: op.id }))}
                  onChange={(operations) => {
                    if (operations.length)
                      update(
                        bindings.map((item) =>
                          item === selected ? { ...item, operations: operations.map(String) } : item
                        )
                      );
                  }}
                />
              ) : null}
            </section>
          );
        })}
        {catalog.data?.connectors.some((item) => item.connectorId === 'http-request') ? (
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
        ) : null}
      </Drawer>
    </div>
  );
}
