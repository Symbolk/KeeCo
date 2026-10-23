import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Input, Select, Space, Typography, PrimaryActionButton } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api';
import type { RepositoryProvider } from '@keeco/contracts';

/** The same account form is used from settings and the repository browser. */
export function ConnectServiceForm({
  disabled,
  onConnected,
  initialProvider,
  connection
}: {
  disabled?: boolean | undefined;
  onConnected: () => unknown | Promise<unknown>;
  initialProvider?: RepositoryProvider;
  connection?: { connectionId: string; provider: RepositoryProvider; accountLabel: string };
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const client = useQueryClient();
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
  const providers =
    catalog.data?.connectors.filter((item) =>
      ['github', 'gitee', 'http-request'].includes(item.connectorId)
    ) ?? [];
  const provider =
    selected ||
    providers.find((item) => item.connectorId === 'github')?.connectorId ||
    providers[0]?.connectorId ||
    '';
  const repository = provider === 'github' || provider === 'gitee';
  const ready =
    !!provider && token.length >= 8 && (repository || (!!label.trim() && !!audience.trim()));
  async function connect() {
    if (connecting || !ready) return;
    setConnecting(true);
    setError(undefined);
    try {
      if (connection)
        await apiCommand(
          `/api/v1/connections/${encodeURIComponent(connection.connectionId)}/credential`,
          { accessToken: token }
        );
      else
        await apiCommand('/api/v1/connections', {
          connectorId: provider,
          visibility: 'personal',
          account: {
            ...(label.trim() ? { accountLabel: label.trim() } : {}),
            ...(!repository ? { audience: audience.trim() } : {}),
            accessToken: token,
            operations: repository ? ['repositories', 'repository', 'branches'] : ['get']
          }
        });
      setToken('');
      await Promise.all([
        client.invalidateQueries({ queryKey: ['connections-view'] }),
        client.invalidateQueries({ queryKey: ['repository-connections'] }),
        client.invalidateQueries({ queryKey: ['agent-connector-accounts'] }),
        client.invalidateQueries({ queryKey: ['repository-branches'] })
      ]);
      await onConnected();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '连接失败，请检查服务和凭据。');
    } finally {
      setConnecting(false);
    }
  }
  return (
    <section>
      <h3>
        {connection
          ? interfaceCopy('更新 {{v0}} 的令牌', { v0: connection.accountLabel })
          : interfaceCopy('连接服务账号')}
      </h3>
      <Space orientation="vertical" style={{ width: '100%' }}>
        {!connection && (
          <Select
            aria-label={interfaceCopy('服务提供方')}
            value={provider || undefined}
            disabled={connecting || catalog.isPending}
            style={{ width: '100%' }}
            options={providers.map((item) => ({
              value: item.connectorId,
              label: item.title || item.connectorId
            }))}
            onChange={(value) => {
              setSelected(value);
              setToken('');
              setError(undefined);
            }}
          />
        )}
        {repository ? (
          <p>
            {interfaceCopy(
              '验证账号后可读取有权访问的仓库和分支。令牌加密保存在当前后端，不会写入会话或项目文件。'
            )}
          </p>
        ) : (
          <p>{interfaceCopy('凭据仅用于指定 HTTPS 服务，新连接授予 GET 读取权限。')}</p>
        )}
        {!connection && (
          <Input
            aria-label={interfaceCopy('账号名称')}
            placeholder={
              repository
                ? interfaceCopy('账号备注（可选，默认使用已验证账号）')
                : interfaceCopy('账号名称')
            }
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            disabled={connecting}
          />
        )}
        {!repository && (
          <Input
            aria-label={interfaceCopy('服务地址')}
            name="connector-service-origin"
            autoComplete="url"
            placeholder="https://api.example.com"
            value={audience}
            onChange={(event) => setAudience(event.target.value)}
            disabled={connecting}
          />
        )}
        <Input.Password
          aria-label={interfaceCopy('访问令牌')}
          name="connector-access-token"
          placeholder={interfaceCopy('访问令牌')}
          autoComplete="new-password"
          value={token}
          maxLength={4096}
          onChange={(event) => setToken(event.target.value)}
          disabled={connecting}
        />
        {repository && (
          <p>
            <a
              href={
                provider === 'github'
                  ? 'https://github.com/settings/personal-access-tokens/new'
                  : 'https://gitee.com/profile/personal_access_tokens'
              }
              target="_blank"
              rel="noreferrer"
            >
              {interfaceCopy('在 ')}
              {provider === 'github' ? 'GitHub' : 'Gitee'}
              {interfaceCopy(' 创建访问令牌')}
            </a>
          </p>
        )}
        {!catalog.isPending && !catalog.isError && !providers.length && (
          <p role="status">{interfaceCopy('当前后端没有启用可连接的服务。')}</p>
        )}
        {error || catalog.isError ? (
          <Typography.Text type="danger" role="alert">
            {error || interfaceCopy('无法读取可连接的服务，请重新打开后重试。')}
          </Typography.Text>
        ) : null}
        <PrimaryActionButton
          loading={connecting}
          disabled={disabled || !ready}
          onClick={() => void connect()}
        >
          {connection ? interfaceCopy('验证并更新令牌') : interfaceCopy('验证并连接')}
        </PrimaryActionButton>
      </Space>
    </section>
  );
}
