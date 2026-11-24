import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import './ConnectServiceForm.css';
import { RepositoryAuthorization } from '@keeco/plugins/projects/client/RepositoryAuthorization';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { isRepositoryProvider } from '@keeco/shared/repositoryProviders';
import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input, Select, PrimaryActionButton } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api';
import type { ManagedConnection, RepositoryProvider } from '@keeco/contracts';

export type ServiceProvider = RepositoryProvider | 'http-request';
export type ServiceCredentialTarget = {
  connectionId: string;
  provider: RepositoryProvider;
  accountLabel: string;
};
const supported = (value: string): value is ServiceProvider =>
  ['github', 'gitee', 'http-request'].includes(value);

/** Settings, repositories and agent configuration share the same connection lifecycle. */
export function ConnectServiceForm({
  disabled,
  onConnected,
  initialProvider,
  fixedProvider,
  connection,
  showTitle = true,
  onBusyChange
}: {
  disabled?: boolean | undefined;
  onConnected: (connection: ManagedConnection) => unknown | Promise<unknown>;
  initialProvider?: ServiceProvider;
  fixedProvider?: ServiceProvider;
  connection?: ServiceCredentialTarget;
  showTitle?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const fieldId = useId();
  const client = useQueryClient();
  const pending = useRef(false);
  const [selected, setSelected] = useState<string>(connection?.provider ?? initialProvider ?? '');
  const [label, setLabel] = useState('');
  const [audience, setAudience] = useState('');
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();
  const catalog = useQuery({
    queryKey: ['connections-catalog'],
    retry: false,
    queryFn: () =>
      apiGet<{ connectors: { connectorId: string; title: string }[] }>('/api/v1/connectors')
  });
  const providers = catalog.data?.connectors.filter((item) => supported(item.connectorId)) ?? [];
  const provider =
    connection?.provider || fixedProvider || selected || providers[0]?.connectorId || '';
  const repository = isRepositoryProvider(provider);
  const available =
    !!connection || (!catalog.isError && providers.some((item) => item.connectorId === provider));
  const accessToken = token.trim();
  let serviceOrigin = '';
  try {
    const url = new URL(audience.trim());
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/'
    )
      serviceOrigin = url.origin;
  } catch {
    /* Field validation below; the backend independently validates outbound targets. */
  }
  const ready =
    available &&
    accessToken.length >= 8 &&
    !/\s/.test(accessToken) &&
    !!label.trim() &&
    !!serviceOrigin;
  async function connect() {
    if (repository || disabled || pending.current || !ready) return;
    pending.current = true;
    setConnecting(true);
    onBusyChange?.(true);
    setError(undefined);
    try {
      const result = await apiCommand<{ connection: ManagedConnection }>('/api/v1/connections', {
        connectorId: 'http-request',
        visibility: 'personal',
        account: {
          accountLabel: label.trim(),
          audience: serviceOrigin,
          accessToken,
          operations: ['get']
        }
      });
      setToken('');
      await Promise.all([
        client.invalidateQueries({ queryKey: ['connections-view'] }),
        client.invalidateQueries({ queryKey: ['repository-connections'] }),
        client.invalidateQueries({ queryKey: ['agent-connector-accounts'] }),
        client.invalidateQueries({ queryKey: ['repository-branches'] })
      ]);
      await onConnected(result.connection);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '连接失败，请检查服务和凭据。');
    } finally {
      pending.current = false;
      setConnecting(false);
      onBusyChange?.(false);
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void connect();
      }}
    >
      {showTitle && (
        <h3>
          {connection
            ? interfaceCopy('重新授权 {{v0}}', { v0: connection.accountLabel })
            : interfaceCopy('连接服务账号')}
        </h3>
      )}
      <div className="connection-service-fields">
        {!connection && !fixedProvider && (
          <>
            <label htmlFor={`${fieldId}-provider`}>{interfaceCopy('服务提供方')}</label>
            <Select
              id={`${fieldId}-provider`}
              aria-label={interfaceCopy('服务提供方')}
              value={provider || undefined}
              disabled={disabled || connecting || catalog.isPending}
              loading={catalog.isFetching}
              style={{ width: '100%' }}
              options={providers.map((item) => ({
                value: item.connectorId,
                label: item.title || item.connectorId
              }))}
              onChange={(value) => {
                setSelected(value);
                setToken('');
                setAudience('');
                setLabel('');
                setError(undefined);
              }}
            />
          </>
        )}
        {repository && (
          <RepositoryAuthorization
            key={`${provider}:${connection?.connectionId ?? 'new'}`}
            provider={provider}
            connectionId={connection?.connectionId}
            disabled={disabled}
            onBusyChange={(busy) => {
              setConnecting(busy);
              onBusyChange?.(busy);
            }}
            onConnected={async (connected) => {
              await Promise.all([
                client.invalidateQueries({ queryKey: ['connections-view'] }),
                client.invalidateQueries({ queryKey: ['repository-connections'] }),
                client.invalidateQueries({ queryKey: ['agent-connector-accounts'] })
              ]);
              await onConnected(connected);
            }}
          />
        )}
        {provider === 'http-request' && (
          <>
            <p>{interfaceCopy('权限：指定 HTTPS 服务的 GET 请求')}</p>
            <p>{interfaceCopy('凭据存储：当前后端（加密）')}</p>
            <label htmlFor={`${fieldId}-label`}>{interfaceCopy('账号名称')}</label>
            <Input
              id={`${fieldId}-label`}
              aria-label={interfaceCopy('账号名称')}
              value={label}
              maxLength={200}
              onChange={(event) => setLabel(event.target.value)}
              disabled={disabled || connecting}
            />
            <label htmlFor={`${fieldId}-origin`}>{interfaceCopy('服务地址')}</label>
            <Input
              id={`${fieldId}-origin`}
              aria-label={interfaceCopy('服务地址')}
              name="connector-service-origin"
              autoComplete="url"
              placeholder="https://api.example.com"
              value={audience}
              onChange={(event) => setAudience(event.target.value)}
              disabled={disabled || connecting}
              status={audience.trim() && !serviceOrigin ? 'error' : undefined}
            />
            {audience.trim() && !serviceOrigin && (
              <StatusNotice as="span" tone="error" role="alert">
                {interfaceCopy('请输入 HTTPS 服务域名，不含路径、查询参数或账号密码。')}
              </StatusNotice>
            )}
            <label htmlFor={`${fieldId}-token`}>{interfaceCopy('访问令牌')}</label>
            <Input.Password
              id={`${fieldId}-token`}
              aria-label={interfaceCopy('访问令牌')}
              name="connector-access-token"
              autoComplete="new-password"
              value={token}
              maxLength={4096}
              onChange={(event) => setToken(event.target.value)}
              disabled={disabled || connecting}
            />
            {/\s/.test(accessToken) && (
              <StatusNotice as="span" tone="warning" role="alert">
                {interfaceCopy('访问令牌不能包含空白字符。')}
              </StatusNotice>
            )}
          </>
        )}
        {!connection && !catalog.isPending && !catalog.isError && !providers.length && (
          <StatusNotice as="p" tone="info" role="status">
            {interfaceCopy('当前后端没有启用可连接的服务。')}
          </StatusNotice>
        )}
        {!connection &&
          selected &&
          !available &&
          !catalog.isPending &&
          !catalog.isError &&
          !!providers.length && (
            <StatusNotice as="p" tone="warning" role="alert">
              {interfaceCopy('所选服务当前不可用，请选择其他服务。')}
            </StatusNotice>
          )}
        {error && (
          <StatusNotice as="span" tone="error" role="alert">
            {error}
          </StatusNotice>
        )}
        {!connection && catalog.isError && (
          <>
            <StatusNotice as="span" tone="warning" role="alert">
              {interfaceCopy('无法读取可连接的服务。')}
            </StatusNotice>
            <Button type="text" loading={catalog.isFetching} onClick={() => void catalog.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          </>
        )}
        {!repository && (
          <PrimaryActionButton htmlType="submit" loading={connecting} disabled={disabled || !ready}>
            {interfaceCopy('保存连接')}
          </PrimaryActionButton>
        )}
      </div>
    </form>
  );
}
