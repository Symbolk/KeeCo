import { Alert, Button, Empty, Modal, Skeleton } from '@keeco/components/basic';
import {
  ConnectionDialogTitle,
  DisconnectAccountButton
} from '@keeco/components/basic/ConnectionDialogTitle';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { apiCommand, apiGet } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { FeishuConnectionDialog } from '../feishu/client/dialog';
import { TencentConnectionDialog } from '../tencent-meeting/client/dialog';
import { managedConnectionSchema, type ManagedConnection } from '@keeco/contracts';
import { BookMarked, Plus } from 'lucide-react';
import { ServiceAccountRow, serviceAccountName } from './ServiceAccountRow';
import { CaldavConnectionDialog } from '../tencent-meeting/client/caldav-connection';
import { TencentConnectionMethods } from '../tencent-meeting/client/methods';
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
  const services = (catalog.data?.connectors ?? []).filter(
    (item) => item.kind === 'service' && connectorIds.includes(item.connectorId)
  );
  const service = services[0];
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
  const [repositoryAccount, setRepositoryAccount] = useState<string>();
  const repository = provider === 'github' || provider === 'gitee';
  const tencent = provider === 'tencent-meeting';
  const accountPanel = repository || tencent;
  const [calendarOpen, setCalendarOpen] = useState(false);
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
    assertActive();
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
  function browseRepositories(connectionId: string) {
    return (
      <Button
        type="primary"
        icon={<BookMarked size={16} aria-hidden />}
        onClick={() => setRepositoryAccount(connectionId)}
      >
        {interfaceCopy('代码仓库')}
      </Button>
    );
  }
  function isOwner(connection: ManagedConnection) {
    return user?.kind === 'local-owner'
      ? !!user.ownerId && connection.ownerId === user.ownerId
      : !!user?.accountId && connection.ownerAccountId === user.accountId;
  }
  const hasAccounts = connections.length > 0 || indexed.length > 0;
  return (
    <section
      className={
        accountPanel ? 'plugin-service-accounts service-accounts-panel' : 'plugin-service-accounts'
      }
      aria-label={interfaceCopy('账号与授权')}
    >
      {(!embedded || (!readOnly && !tencent)) && (
        <header>
          {!embedded && <h2>{interfaceCopy('账号与授权')}</h2>}
          {tencent && !readOnly && service && accounts.isSuccess && !hasAccounts && (
            <span className="tencent-connection-empty">{interfaceCopy('尚未连接账号')}</span>
          )}
          {!readOnly && !tencent && (
            <Button
              type={repository && !hasAccounts ? 'primary' : 'text'}
              icon={repository && <Plus size={16} aria-hidden />}
              disabled={!service || accounts.isPending || accounts.isError}
              onClick={() => {
                setTarget(undefined);
                setOpen(true);
              }}
            >
              {interfaceCopy('连接账号')}
            </Button>
          )}
        </header>
      )}
      {!accountPanel && (
        <dl className="plugin-service-facts">
          <dt>{interfaceCopy('连接方式')}</dt>
          <dd>{provider === 'feishu' ? 'OAuth' : 'Bearer Token'}</dd>
        </dl>
      )}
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
      ) : !hasAccounts ? (
        tencent && !readOnly && service ? null : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={interfaceCopy('尚未连接账号')} />
        )
      ) : (
        <ul className="plugin-service-list">
          {indexed.map((row) => (
            <PluginAccountGrant
              key={row.connectionId}
              row={row}
              readOnly={
                readOnly ||
                connections.some((item) => item.connectionId === row.connectionId && !isOwner(item))
              }
              refresh={refreshAccounts}
              repositoryAction={
                repository &&
                !readOnly &&
                connections.some(
                  (item) => item.connectionId === row.connectionId && item.status === 'active'
                ) &&
                browseRepositories(row.connectionId)
              }
            />
          ))}
          {connections
            .filter(
              (connection) => !indexed.some((row) => row.connectionId === connection.connectionId)
            )
            .map((connection) => {
              const owner = isOwner(connection);
              const ownership = interfaceCopy(
                connection.visibility === 'organization'
                  ? '企业共享'
                  : owner
                    ? '我的账号'
                    : '共享账号'
              );
              const method = interfaceCopy(
                connection.authorizationMethod
                  ? methodLabels[connection.authorizationMethod]
                  : '未记录'
              );
              const operations = connection.grantedOperations.map((id) => ({
                id,
                title:
                  catalog.data?.connectors
                    .find((entry) => entry.connectorId === connection.connectorId)
                    ?.operations.find((item) => item.id === id)?.title ?? id
              }));
              const canManage = !readOnly && owner && connection.status !== 'revoked';
              const remove = canManage && (
                <DisconnectAccountButton
                  name={serviceAccountName(connection.accountLabel, connection.connectorId)}
                  detail={interfaceCopy(
                    'KeeCo 将停止使用这个账号。第三方平台的授权可前往该平台管理。'
                  )}
                  onConfirm={() => disconnect(connection.connectionId)}
                />
              );
              if (accountPanel) {
                return (
                  <ServiceAccountRow
                    key={connection.connectionId}
                    connection={connection}
                    statusLabel={interfaceCopy(statusLabels[connection.status])}
                    ownership={ownership}
                    method={method}
                    operations={operations}
                  >
                    {!readOnly && (canManage || (repository && connection.status === 'active')) && (
                      <>
                        {repository &&
                          connection.status === 'active' &&
                          browseRepositories(connection.connectionId)}
                        {repository && canManage && (
                          <Button
                            type={connection.status === 'active' ? 'text' : 'primary'}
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
                        {remove}
                      </>
                    )}
                  </ServiceAccountRow>
                );
              }
              return (
                <li key={connection.connectionId}>
                  <div className="plugin-service-account-heading">
                    <strong>{connection.accountLabel}</strong>
                    <span>{interfaceCopy(statusLabels[connection.status])}</span>
                  </div>
                  <dl className="plugin-service-facts">
                    <dt>{interfaceCopy('归属')}</dt>
                    <dd>{ownership}</dd>
                    <dt>{interfaceCopy('使用的认证方式')}</dt>
                    <dd>{method}</dd>
                    <dt>{interfaceCopy('已授权操作')}</dt>
                    <dd>
                      {operations.map((op) => op.title).join('、') || interfaceCopy('未授权')}
                    </dd>
                  </dl>
                  {canManage && <div className="plugin-service-account-actions">{remove}</div>}
                </li>
              );
            })}
        </ul>
      )}
      {tencent && !readOnly && service && !accounts.isError && !accounts.isPending && (
        <TencentConnectionMethods
          webAvailable={services.some((entry) => entry.connectorId === 'tencent-meeting-cli')}
          calendarAvailable={services.some(
            (entry) => entry.connectorId === 'tencent-meeting-calendar'
          )}
          hasWebAccount={connections.some(
            (item) =>
              item.connectorId === 'tencent-meeting-cli' &&
              item.status !== 'revoked' &&
              isOwner(item)
          )}
          onWeb={() => setOpen(true)}
          onCalendar={() => setCalendarOpen(true)}
        />
      )}
      {(provider === 'github' || provider === 'gitee' || provider === 'http-request') && (
        <Modal
          title={
            <ConnectionDialogTitle>
              {interfaceCopy(target ? '重新授权' : '连接账号')} ·{' '}
              {provider === 'github' ? 'GitHub' : provider === 'gitee' ? 'Gitee' : 'HTTP'}
            </ConnectionDialogTitle>
          }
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
      {tencent && calendarOpen && (
        <CaldavConnectionDialog
          open
          returnAfterAuthorization
          onClose={() => setCalendarOpen(false)}
          onConnected={refreshAccounts}
          assertActive={assertActive}
          onSelectCalendar={async () => {}}
        />
      )}
      <RepositoryBrowserDialog
        open={Boolean(repositoryAccount)}
        onClose={() => setRepositoryAccount(undefined)}
        initialConnectionId={repositoryAccount}
      />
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
