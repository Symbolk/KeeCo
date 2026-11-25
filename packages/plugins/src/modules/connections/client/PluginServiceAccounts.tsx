import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { GithubOutlined } from '@ant-design/icons';
import giteeLogo from '@keeco/shared/assets/logos/communications/gitee.svg';
import {
  PluginConnectionMessage,
  PluginConnectionSection,
  PluginAccountRow,
  ConnectAccountRow
} from '@keeco/components/advanced/market/PluginAccountRow';
import { Alert, Button, Empty, Modal, Skeleton } from '@keeco/components/basic';
import {
  ConnectionDialogTitle,
  DisconnectAccountButton
} from '@keeco/components/basic/ConnectionDialogTitle';
import { apiCommand, apiGet } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { isRepositoryProvider, repositoryProviderName } from '@keeco/shared/repositoryProviders';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { FeishuConnectionDialog } from '@keeco/plugins/feishu/client';
import { TencentConnectionDialog } from '../tencent-meeting/client/dialog';
import { managedConnectionSchema, type ManagedConnection } from '@keeco/contracts';
import { BookMarked, Link2, Plus, RefreshCw, UserRound } from 'lucide-react';
import { ServiceAccountRow, serviceAccountName } from './ServiceAccountRow';
import { CaldavConnectionDialog } from '../tencent-meeting/client/caldav-connection';
import { TencentConnectionMethods } from '../tencent-meeting/client/methods';
import { isIndexedConnection } from './connectionRows';
import { listConnections } from './connectionAttempt';
import { PluginAccountGrant } from './PluginAccountGrant';
export { PluginAccountGrant };
import type { ServiceProvider } from './ConnectServiceForm';
export type PluginAccountProvider = ServiceProvider | 'feishu' | 'tencent-meeting';
import { ConnectServiceForm, type ServiceCredentialTarget } from './ConnectServiceForm';
import './PluginServiceAccounts.css';
import { RepositoryBrowserDialog } from '@keeco/plugins/projects/client/RepositoryBrowserDialog';

import {
  PluginAccessPanel,
  PluginOperationList
} from '@keeco/components/advanced/market/PluginAccessPanel';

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
  summary = false,
  compact = false,
  readOnly = false
}: {
  provider: PluginAccountProvider;
  /** Omit the section title when a parent already names 连接与授权. */
  embedded?: boolean;
  summary?: boolean;
  compact?: boolean;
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
  const repository = isRepositoryProvider(provider);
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
  const [detailsId, setDetailsId] = useState<string>();
  const tencentWeb = services.some((entry) => entry.connectorId === 'tencent-meeting-cli');
  const tencentCalendar = services.some(
    (entry) => entry.connectorId === 'tencent-meeting-calendar'
  );
  const hasTencentWebAccount = connections.some(
    (item) =>
      item.connectorId === 'tencent-meeting-cli' && item.status !== 'revoked' && isOwner(item)
  );
  const summaryRows =
    summary || compact
      ? [
          ...indexed
            .filter((row) => row.status !== 'revoked')
            .map((row) => ({
              id: row.connectionId,
              webAuthorization: row.authMethod === 'oauth-pkce' || row.authMethod === 'device-code',
              label: row.displayLabel || interfaceCopy('账号') + ' · ' + row.connectionId.slice(-8),
              status:
                row.status === 'revoke_pending'
                  ? '正在断开'
                  : row.status === 'reauth_required' ||
                      (row.expiresAt && Date.parse(row.expiresAt) <= Date.now())
                    ? '需要重新授权'
                    : '已连接'
            })),
          ...connections
            .filter(
              (row) =>
                row.status !== 'revoked' &&
                !indexed.some((item) => item.connectionId === row.connectionId)
            )
            .map((row) => ({
              id: row.connectionId,
              webAuthorization:
                row.authorizationMethod === 'oauth' || row.connectorId === 'tencent-meeting-cli',
              label: serviceAccountName(row.accountLabel, row.connectorId),
              status: statusLabels[row.status]
            }))
        ]
      : [];
  const tencentMethods = tencent && (
    <TencentConnectionMethods
      webAvailable={tencentWeb}
      calendarAvailable={tencentCalendar}
      hasWebAccount={hasTencentWebAccount}
      onWeb={() => {
        setOpen(true);
      }}
      onCalendar={() => {
        setCalendarOpen(true);
      }}
    />
  );
  function accountRows(id?: string) {
    return (
      <ul className="plugin-service-list">
        {indexed
          .filter(
            (row) => (!id || row.connectionId === id) && (!compact || row.status !== 'revoked')
          )
          .map((row) => (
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
            (connection) =>
              (!id || connection.connectionId === id) &&
              (!compact || connection.status !== 'revoked') &&
              !indexed.some((row) => row.connectionId === connection.connectionId)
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
            const supported =
              services.find((entry) => entry.connectorId === connection.connectorId)?.operations ??
              [];
            const canManage = !readOnly && owner && connection.status !== 'revoked';
            const editOperations =
              canManage && connection.status === 'active' && !!supported.length;
            const operations = (
              editOperations
                ? [...new Set([...supported.map((op) => op.id), ...connection.grantedOperations])]
                : connection.grantedOperations
            ).map((id) => ({ id, title: supported.find((op) => op.id === id)?.title ?? id }));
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
                  onChangeOperation={
                    editOperations
                      ? async (id, allowed) => {
                          assertActive();
                          await apiCommand(
                            `/api/v1/connections/${encodeURIComponent(connection.connectionId)}/operations`,
                            {
                              operations: [id],
                              allowed
                            }
                          );
                          await refreshAccounts();
                        }
                      : undefined
                  }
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
                  <dd>{operations.map((op) => op.title).join('、') || interfaceCopy('未授权')}</dd>
                </dl>
                {canManage && <div className="plugin-service-account-actions">{remove}</div>}
              </li>
            );
          })}
      </ul>
    );
  }
  return (
    <section
      className={
        accountPanel ? 'plugin-service-accounts service-accounts-panel' : 'plugin-service-accounts'
      }
      aria-label={interfaceCopy('账号与授权')}
    >
      {!compact && !summary && (!embedded || (!readOnly && !tencent)) && (
        <header>
          {!embedded && <h2>{interfaceCopy('账号与授权')}</h2>}
          {tencent && !readOnly && service && accounts.isSuccess && !hasAccounts && (
            <StatusNotice as="span" tone="warning" className="tencent-connection-empty">
              {interfaceCopy('尚未连接账号')}
            </StatusNotice>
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
      {!compact && !summary && !accountPanel && (
        <dl className="plugin-service-facts">
          <dt>{interfaceCopy('连接方式')}</dt>
          <dd>{provider === 'feishu' ? 'OAuth' : 'Bearer Token'}</dd>
        </dl>
      )}
      {!compact && catalog.isError && (
        <Alert
          type="error"
          title={interfaceCopy('无法读取可连接的服务。')}
          action={
            <Button
              variant="outlined"
              icon={<RefreshCw size={15} />}
              onClick={() => void catalog.refetch()}
            >
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      {!compact && !catalog.isPending && !catalog.isError && !service && (
        <StatusNotice as="p" tone="info" role="status">
          {interfaceCopy('当前后端没有启用此服务。')}
        </StatusNotice>
      )}
      {summary && accounts.isSuccess && (
        <div className="plugin-account-row">
          <UserRound size={18} aria-hidden />
          <div className="plugin-account-description">
            <strong>{interfaceCopy('账号')}</strong>
            {summaryRows.length ? (
              summaryRows.map((row) => (
                <small key={row.id}>
                  {row.label && row.label + ' · '}
                  {interfaceCopy(row.status)}
                </small>
              ))
            ) : (
              <StatusNotice as="small" tone="warning">
                {interfaceCopy('未连接')}
              </StatusNotice>
            )}
          </div>
          {!readOnly && service && !summaryRows.length && (
            <Button
              variant="outlined"
              icon={<Link2 size={16} />}
              onClick={() => {
                if (tencent && !services.some((s) => s.connectorId === 'tencent-meeting-cli'))
                  setCalendarOpen(true);
                else setOpen(true);
              }}
            >
              {interfaceCopy('连接账号')}
            </Button>
          )}
        </div>
      )}
      {compact ? (
        <>
          <PluginConnectionSection
            label={interfaceCopy('已连接的账号')}
            title={interfaceCopy(
              tencent && !tencentWeb && tencentCalendar ? '日历同步' : '账号认证'
            )}
          >
            {accounts.isSuccess &&
              summaryRows.map((row) => (
                <PluginAccountRow
                  key={row.id}
                  name={row.label}
                  status={interfaceCopy(
                    row.status === '已连接' && row.webAuthorization ? '已认证' : row.status
                  )}
                  onManage={() => setDetailsId(row.id)}
                />
              ))}
            {accounts.isError || catalog.isError ? (
              <PluginConnectionMessage
                error
                action={
                  <Button
                    variant="outlined"
                    onClick={() => {
                      if (accounts.isError) void accounts.refetch();
                      if (catalog.isError) void catalog.refetch();
                    }}
                  >
                    {interfaceCopy('重试')}
                  </Button>
                }
              >
                {interfaceCopy(
                  accounts.isError ? '账号授权暂时无法读取' : '无法读取可连接的服务。'
                )}
              </PluginConnectionMessage>
            ) : accounts.isPending || catalog.isPending ? (
              <PluginConnectionMessage>{interfaceCopy('正在读取账号状态')}</PluginConnectionMessage>
            ) : !service ? (
              <PluginConnectionMessage>
                {interfaceCopy('当前后端没有启用此服务。')}
              </PluginConnectionMessage>
            ) : readOnly && !summaryRows.length ? (
              <PluginConnectionMessage>{interfaceCopy('尚未连接账号')}</PluginConnectionMessage>
            ) : (
              !readOnly &&
              (!tencent || !hasTencentWebAccount) && (
                <ConnectAccountRow
                  centered={!summaryRows.length}
                  label={interfaceCopy(
                    tencent && !tencentWeb
                      ? '配置日历同步'
                      : summaryRows.length
                        ? '连接另一个账号'
                        : '去认证'
                  )}
                  onConnect={() => {
                    setTarget(undefined);
                    if (tencent && !tencentWeb) setCalendarOpen(true);
                    else setOpen(true);
                  }}
                />
              )
            )}
          </PluginConnectionSection>
          {accounts.isSuccess && (!!service || summaryRows.length > 0) && (
            <PluginAccessPanel
              title={interfaceCopy(repository ? '代码仓库访问权限' : '操作授权')}
              action={interfaceCopy(summaryRows.length && !readOnly ? '管理权限' : '查看权限')}
            >
              {summaryRows.length ? (
                accountRows()
              ) : service ? (
                <PluginOperationList
                  operations={services.flatMap((entry) =>
                    entry.operations.map((op) => ({ ...op, id: entry.connectorId + '/' + op.id }))
                  )}
                />
              ) : (
                <p>{interfaceCopy('当前后端没有启用此服务。')}</p>
              )}
              {tencentWeb && tencentCalendar && !readOnly && (
                <Button type="primary" onClick={() => setCalendarOpen(true)}>
                  {interfaceCopy('配置日历同步')}
                </Button>
              )}
            </PluginAccessPanel>
          )}
          {detailsId && (
            <Modal
              open
              footer={null}
              title={summaryRows.find((row) => row.id === detailsId)?.label}
              onCancel={() => setDetailsId(undefined)}
            >
              {accountRows(detailsId)}
            </Modal>
          )}
        </>
      ) : accounts.isPending ? (
        <Skeleton active paragraph={{ rows: summary ? 1 : 3 }} />
      ) : accounts.isError ? (
        <Alert
          type="error"
          title={interfaceCopy('账号授权暂时无法读取')}
          action={
            <Button
              variant="outlined"
              icon={<RefreshCw size={15} />}
              onClick={() => void accounts.refetch()}
            >
              {interfaceCopy('重试')}
            </Button>
          }
        />
      ) : summary ? null : !hasAccounts ? (
        tencent && !readOnly && service ? null : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={interfaceCopy('尚未连接账号')} />
        )
      ) : (
        accountRows()
      )}
      {!summary &&
        tencent &&
        !readOnly &&
        service &&
        !accounts.isError &&
        !accounts.isPending &&
        !compact &&
        tencentMethods}
      {(isRepositoryProvider(provider) || provider === 'http-request') && (
        <Modal
          title={
            <ConnectionDialogTitle
              mark={
                provider === 'github' ? (
                  <GithubOutlined />
                ) : provider === 'gitee' ? (
                  <img src={giteeLogo} alt="" />
                ) : undefined
              }
            >
              {interfaceCopy(target ? '重新授权' : '连接账号')} ·{' '}
              {isRepositoryProvider(provider) ? repositoryProviderName(provider) : 'HTTP'}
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
