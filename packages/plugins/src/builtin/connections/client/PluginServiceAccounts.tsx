import { Alert, Button, Empty, Modal, Skeleton } from '@keeco/components/basic';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { apiCommand, apiGet } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { FeishuConnectionDialog } from '../feishu/client/dialog';
import { TencentConnectionDialog } from '../tencent-meeting/client/dialog';
import { managedConnectionSchema } from '@keeco/contracts';
import { isIndexedConnection } from './connectionRows';
import { listConnections } from './connectionAttempt';
import { PluginAccountGrant } from './PluginAccountGrant';
import type { ServiceProvider } from './ConnectServiceForm';
export type PluginAccountProvider = ServiceProvider | 'feishu' | 'tencent-meeting';
import { ConnectServiceForm, type ServiceCredentialTarget } from './ConnectServiceForm';
import './PluginServiceAccounts.css';
import { RepositoryBrowserDialog } from '@keeco/plugins/builtin/projects/client/RepositoryBrowserDialog';

type ServiceCatalog = {
  connectors: { connectorId: string; kind: string; operations: { id: string; title: string }[] }[];
};
const statusLabels = {
  active: '已连接',
  pending: '待确认',
  degraded: '连接异常',
  expired: '授权已过期',
  revoked: '已断开'
};
const methodLabels = {
  oauth: 'OAuth',
  'access-token': '访问令牌',
  bearer: 'Bearer Token',
  'app-password': '日历同步密码',
  'provider-authorization': '服务网页授权'
};

export function PluginServiceAccounts({
  provider,
  embedded = false,
  readOnly = false
}: {
  provider: PluginAccountProvider;
  /** Omit the section title when a parent already names 连接与授权. */
  embedded?: boolean;
  readOnly?: boolean;
}) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const client = useQueryClient();
  const accounts = useQuery({
    queryKey: ['connections-view', 'plugin', authSubjectId(user), user?.tenantId, provider],
    queryFn: listConnections,
    retry: false
  });
  const catalog = useQuery({
    queryKey: ['connections-catalog'],
    queryFn: () => apiGet<ServiceCatalog>('/api/v1/connectors'),
    retry: false
  });
  const connectorIds =
    provider === 'feishu'
      ? ['feishu-calendar']
      : provider === 'tencent-meeting'
        ? ['tencent-meeting-cli', 'tencent-meeting-calendar']
        : [provider];
  const service = catalog.data?.connectors.find(
    (item) => item.kind === 'service' && connectorIds.includes(item.connectorId)
  );
  const connections = (accounts.data?.connections ?? [])
    .filter(
      (row) =>
        !isIndexedConnection(row) &&
        row.kind === 'service' &&
        connectorIds.includes(String(row.connectorId))
    )
    .map((row) => managedConnectionSchema.parse(row));
  const indexed = (accounts.data?.connections ?? [])
    .filter(isIndexedConnection)
    .filter((row) => row.providerId === provider);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<ServiceCredentialTarget>();
  const [busy, setBusy] = useState(false);
  const [repositories, setRepositories] = useState(false);
  const repository = provider === 'github' || provider === 'gitee';
  const subjectId = authSubjectId(user);
  const currentSubject = useRef(subjectId);
  currentSubject.current = subjectId;
  const assertActive = useCallback(() => {
    if (!subjectId || currentSubject.current !== subjectId)
      throw new Error('当前身份已变化，请重新打开插件。');
  }, [subjectId]);
  const refreshAccounts = useCallback(async () => {
    await Promise.all(
      ['connections-view', 'repository-connections', 'agent-connector-accounts'].map((key) =>
        client.invalidateQueries({ queryKey: [key] })
      )
    );
  }, [client]);
  async function disconnect(connectionId: string) {
    const connection = connections.find((item) => item.connectionId === connectionId);
    if (provider === 'feishu' || provider === 'tencent-meeting') {
      await apiCommand(`/api/v1/connectors/${provider}`, {
        action:
          connection?.connectorId === 'tencent-meeting-calendar'
            ? 'disconnect-calendar'
            : 'disconnect',
        connectionId
      });
    } else
      await apiCommand(`/api/v1/connections/${encodeURIComponent(connectionId)}/disconnect`, {});
    await refreshAccounts();
  }
  return (
    <section className="plugin-service-accounts" aria-label={interfaceCopy('账号与授权')}>
      <header>
        {!embedded && <h2>{interfaceCopy('账号与授权')}</h2>}
        {!readOnly && (
          <Button
            type="text"
            disabled={!service || accounts.isPending || accounts.isError}
            onClick={() => {
              setTarget(undefined);
              setOpen(true);
            }}
          >
            {interfaceCopy('连接账号')}
          </Button>
        )}
        {!readOnly && repository && connections.some((item) => item.status === 'active') && (
          <Button type="text" onClick={() => setRepositories(true)}>
            {interfaceCopy('代码仓库')}
          </Button>
        )}
      </header>
      <dl className="plugin-service-facts">
        <dt>{interfaceCopy('连接方式')}</dt>
        <dd>
          {repository || provider === 'feishu'
            ? 'OAuth'
            : provider === 'tencent-meeting'
              ? interfaceCopy('网页授权 / 日历同步账号')
              : 'Bearer Token'}
        </dd>
      </dl>
      {catalog.isError && (
        <Alert
          type="error"
          title={interfaceCopy('无法读取可连接的服务。')}
          action={
            <Button type="text" onClick={() => void catalog.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      {!catalog.isPending && !catalog.isError && !service && (
        <p role="status">{interfaceCopy('当前后端没有启用此服务。')}</p>
      )}
      {accounts.isPending ? (
        <Skeleton active paragraph={{ rows: 3 }} />
      ) : accounts.isError ? (
        <Alert
          type="error"
          title={interfaceCopy('账号授权暂时无法读取')}
          action={
            <Button type="text" onClick={() => void accounts.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      ) : connections.length === 0 && indexed.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={interfaceCopy('尚未连接账号')} />
      ) : (
        <ul className="plugin-service-list">
          {indexed.map((row) => (
            <PluginAccountGrant
              key={row.connectionId}
              row={row}
              readOnly={readOnly}
              refresh={refreshAccounts}
            />
          ))}
          {connections
            .filter(
              (connection) => !indexed.some((row) => row.connectionId === connection.connectionId)
            )
            .map((connection) => {
              const owner =
                user?.kind === 'local-owner'
                  ? !!user.ownerId && connection.ownerId === user.ownerId
                  : !!user?.accountId && connection.ownerAccountId === user.accountId;
              return (
                <li key={connection.connectionId}>
                  <div className="plugin-service-account-heading">
                    <strong>{connection.accountLabel}</strong>
                    <span>{interfaceCopy(statusLabels[connection.status])}</span>
                  </div>
                  <dl className="plugin-service-facts">
                    <dt>{interfaceCopy('归属')}</dt>
                    <dd>
                      {interfaceCopy(
                        connection.visibility === 'organization'
                          ? '企业共享'
                          : owner
                            ? '我的账号'
                            : '共享账号'
                      )}
                    </dd>
                    <dt>{interfaceCopy('使用的认证方式')}</dt>
                    <dd>
                      {connection.authorizationMethod
                        ? interfaceCopy(methodLabels[connection.authorizationMethod])
                        : interfaceCopy('未记录')}
                    </dd>
                    <dt>{interfaceCopy('已授权操作')}</dt>
                    <dd>
                      {connection.grantedOperations
                        .map(
                          (operation) =>
                            catalog.data?.connectors
                              .find((entry) => entry.connectorId === connection.connectorId)
                              ?.operations.find((item) => item.id === operation)?.title ?? operation
                        )
                        .join('、') || interfaceCopy('未授权')}
                    </dd>
                  </dl>
                  {!readOnly && owner && connection.status !== 'revoked' && (
                    <div className="plugin-service-account-actions">
                      {repository && (
                        <Button
                          type="text"
                          disabled={!service}
                          onClick={() => {
                            setTarget({
                              connectionId: connection.connectionId,
                              provider,
                              accountLabel: connection.accountLabel
                            });
                            setOpen(true);
                          }}
                        >
                          {interfaceCopy('重新授权')}
                        </Button>
                      )}
                      <ConfirmActionButton
                        type="text"
                        confirmTitle={`断开「${connection.accountLabel}」？`}
                        confirmContent="后续任务将无法使用这个账号连接；插件和其他账号保留。第三方平台的授权需在该平台管理。"
                        onConfirm={() => disconnect(connection.connectionId)}
                      >
                        {interfaceCopy('断开连接')}
                      </ConfirmActionButton>
                    </div>
                  )}
                </li>
              );
            })}
        </ul>
      )}
      {(provider === 'github' || provider === 'gitee' || provider === 'http-request') && (
        <Modal
          title={interfaceCopy(target ? '重新授权' : '连接账号')}
          open={open}
          onCancel={() => {
            if (!busy) setOpen(false);
          }}
          closable={!busy}
          mask={{ closable: !busy }}
          footer={null}
          overlaySize="compact"
          destroyOnHidden
        >
          <ConnectServiceForm
            showTitle={false}
            fixedProvider={provider}
            connection={target}
            onBusyChange={setBusy}
            onConnected={async () => {
              setOpen(false);
              await refreshAccounts();
            }}
          />
        </Modal>
      )}
      {provider === 'feishu' && open && (
        <FeishuConnectionDialog
          open
          returnAfterAuthorization
          onClose={() => setOpen(false)}
          onConnected={refreshAccounts}
          assertActive={assertActive}
          onSelectCalendar={async () => {}}
        />
      )}
      {provider === 'tencent-meeting' && open && (
        <TencentConnectionDialog
          returnAfterAuthorization
          onClose={() => setOpen(false)}
          onConnected={refreshAccounts}
          assertActive={assertActive}
          onSync={async () => {}}
          onSelectCalendar={async () => {}}
        />
      )}
      <RepositoryBrowserDialog open={repositories} onClose={() => setRepositories(false)} />
    </section>
  );
}

export function PluginServiceCapabilities({ provider }: { provider: PluginAccountProvider }) {
  useInterfaceLanguage();
  const catalog = useQuery({
    queryKey: ['connections-catalog'],
    queryFn: () => apiGet<ServiceCatalog>('/api/v1/connectors'),
    retry: false
  });
  const connectorIds =
    provider === 'feishu'
      ? ['feishu-calendar']
      : provider === 'tencent-meeting'
        ? ['tencent-meeting-cli', 'tencent-meeting-calendar']
        : [provider];
  const titles = [
    ...new Set(
      catalog.data?.connectors
        .filter((entry) => connectorIds.includes(entry.connectorId))
        .flatMap((entry) => entry.operations.map((operation) => operation.title)) ?? []
    )
  ];
  if (catalog.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (catalog.isError)
    return (
      <Alert
        type="error"
        title={interfaceCopy('能力清单暂时无法读取')}
        action={
          <Button type="text" onClick={() => void catalog.refetch()}>
            {interfaceCopy('重试')}
          </Button>
        }
      />
    );
  if (!titles.length) return <p>{interfaceCopy('当前后端没有启用此服务。')}</p>;
  return (
    <div className="plugin-service-capabilities">
      <dl className="plugin-service-facts">
        <dt>{interfaceCopy('支持的授权方式')}</dt>
        <dd>
          {provider === 'github' || provider === 'gitee' || provider === 'feishu'
            ? 'OAuth'
            : provider === 'tencent-meeting'
              ? interfaceCopy('网页授权 / 日历同步账号')
              : 'Bearer Token'}
        </dd>
      </dl>
      <ul>
        {titles.slice(0, 6).map((title) => (
          <li key={title}>{title}</li>
        ))}
      </ul>
      {titles.length > 6 && (
        <Disclosure>
          <Disclosure.Summary>{interfaceCopy('全部操作')}</Disclosure.Summary>
          <ul>
            {titles.slice(6).map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}
