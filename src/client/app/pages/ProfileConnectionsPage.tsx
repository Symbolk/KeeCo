import { useRef, useState } from 'react';
import type { AuthMethodId } from '@keeco/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  ContentState,
  Modal,
  PrimaryActionButton,
  Skeleton
} from '@keeco/components/basic';
import { CustomConnectors, useCustomConnectorCatalog } from './CustomConnectors';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { GenericConnectionDialog } from '@keeco/plugins/builtin/connections/client/GenericConnectionDialog';
import {
  ProviderAppSelectionDialog,
  ProviderAuthMethodSelection
} from '@keeco/plugins/builtin/connections/client/ProviderAppSelectionDialog';
import './ProfileConnectionsPage.css';
import { ApiError } from '../../shared/api/errors';
import { WindowToolbar } from '@keeco/components/advanced/WindowToolbar';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import {
  disconnectConnection,
  listConnectionProviders,
  listConnections,
  listProviderApps,
  migrateLegacyConnection,
  updateConnectionOperations,
  type ProviderCatalogEntry
} from '@keeco/plugins/builtin/connections/client/connectionAttempt';

import {
  connectionOperationChoices,
  connectionScopes,
  connectionScopeTitles,
  isIndexedConnection
} from '@keeco/plugins/builtin/connections/client/connectionRows';

/** §13 过渡期并入的旧连接行。 */
type LegacyConnectionRow = Record<string, unknown> & { id?: string };

/**
 * 设置中的“连接”（2026-10-30 身份、设备与连接器的插件设计 §8）：
 * 提供方目录 + 当前主体可见的连接（本机加远端并入的旧行）。连接先
 * 按提供方声明选择应用；无需应用时直接进入通用连接对话框；
 * 重新授权绑定既有连接；断开与操作开关接真实路由，失败保留状态并显示原因。
 */
export default function ProfileConnectionsPage() {
  useInterfaceLanguage();
  const host = useDesktopWindow();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const customCatalog = useCustomConnectorCatalog();
  // 应用选择对话框保留到关闭之后：登记草稿不因关闭弹窗丢失。
  const [selection, setSelection] = useState<{
    provider: ProviderCatalogEntry;
    open: boolean;
  } | null>(null);
  const [connectTarget, setConnectTarget] = useState<{
    providerId: string;
    title?: string;
    appId: string | null;
    authMethod?: AuthMethodId;
    connectionId: string | null;
    requestedScopes: string[];
    scopeTitles: Record<string, string>;
  } | null>(null);
  const [pendingDisconnect, setPendingDisconnect] = useState<string | null>(null);
  const [disconnectError, setDisconnectError] = useState('');
  const [saving, setSaving] = useState(false);
  const mutationLock = useRef(false);
  const rowActions = useRef(new Map<string, HTMLButtonElement | HTMLAnchorElement>());
  const closeConnection = () => {
    const id = connectTarget?.connectionId;
    setConnectTarget(null);
    if (id) requestAnimationFrame(() => rowActions.current.get(id)?.focus());
  };
  const [migrationError, setMigrationError] = useState<{ id: string; message: string } | null>(
    null
  );
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const providers = useQuery({
    queryKey: ['connections-v1-providers'],
    retry: false,
    queryFn: listConnectionProviders
  });
  const connections = useQuery({
    queryKey: ['connections-v1-list'],
    retry: false,
    queryFn: listConnections
  });
  const apps = useQuery({
    queryKey: ['connections-v1-apps'],
    retry: false,
    queryFn: listProviderApps
  });

  const rows = (connections.data?.connections ?? []).filter(isIndexedConnection);
  const legacyRows = (connections.data?.connections ?? []).filter(
    (row): row is LegacyConnectionRow => !isIndexedConnection(row)
  );
  const serviceProviders =
    providers.data?.providers.filter((entry) => entry.providerId !== 'http-request') ?? [];
  const startConnection = (entry: ProviderCatalogEntry) => {
    if (entry.manifest.applicationRequired === false) {
      setConnectTarget({
        providerId: entry.providerId,
        title: entry.title,
        appId: null,
        connectionId: null,
        requestedScopes: connectionScopes(entry),
        scopeTitles: connectionScopeTitles(entry)
      });
    } else setSelection({ provider: entry, open: true });
  };

  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['connections-v1-list'] }),
      client.invalidateQueries({ queryKey: ['connections-v1-providers'] }),
      client.invalidateQueries({ queryKey: ['connections-v1-apps'] })
    ]);
  };

  const statusCopy: Record<string, string> = {
    active: interfaceCopy('已连接'),
    reauth_required: interfaceCopy('需要重新授权'),
    revoke_pending: interfaceCopy('正在断开'),
    revoked: interfaceCopy('已断开')
  };

  return (
    <div className="profile-connections">
      <WindowToolbar className="profile-connections-heading" disabled={!host?.navigationProvided}>
        {!host?.navigationProvided && <h2>{interfaceCopy('服务连接')}</h2>}
        <PrimaryActionButton onClick={() => setCreating(true)}>
          {interfaceCopy('新建')}
        </PrimaryActionButton>
      </WindowToolbar>
      {error ? <Alert type="error" title={error} /> : null}
      {notice && <p role="status">{interfaceCopy(notice)}</p>}

      <section aria-label={interfaceCopy('已连接的服务')}>
        <h3>{interfaceCopy('已连接的服务')}</h3>
        {connections.isLoading || customCatalog.isPending ? (
          <Skeleton loading active>
            <p />
          </Skeleton>
        ) : connections.isError ? (
          <Alert
            type="error"
            title={interfaceCopy(
              connections.error instanceof ApiError && connections.error.status === 403
                ? '没有权限查看服务连接。'
                : '服务连接暂时无法加载。'
            )}
            action={
              <Button
                type="text"
                loading={connections.isFetching}
                onClick={() => void connections.refetch()}
              >
                {interfaceCopy('重试')}
              </Button>
            }
          />
        ) : rows.length === 0 && legacyRows.length === 0 ? (
          !customCatalog.data?.connectors.length &&
          (!customCatalog.isError ||
            (customCatalog.error instanceof ApiError && customCatalog.error.status === 404)) ? (
            <ContentState
              title={interfaceCopy('暂无连接')}
              description={interfaceCopy('选择下方的服务，连接你已使用的账号。')}
            />
          ) : null
        ) : (
          <ul className="profile-connections-list">
            {rows.map((row) => {
              const provider = providers.data?.providers.find(
                (entry) => entry.providerId === row.providerId
              );
              const operations = provider
                ? connectionOperationChoices(provider).map((operation) => ({
                    ...operation,
                    checked:
                      row.enabledOperations.length === 0 ||
                      row.enabledOperations.includes(operation.id)
                  }))
                : undefined;
              return (
                <li key={row.connectionId} className="profile-connections-row">
                  <div className="profile-connections-row-head">
                    <span>
                      {row.displayLabel ?? provider?.title ?? row.providerId}
                      <span className="profile-connections-status">
                        {statusCopy[row.status] ?? row.status}
                      </span>
                    </span>
                    <span className="profile-connections-row-actions">
                      {provider && (provider.available || row.appId) ? (
                        <Button
                          type="text"
                          disabled={saving}
                          ref={(element) => {
                            if (element) rowActions.current.set(row.connectionId, element);
                            else rowActions.current.delete(row.connectionId);
                          }}
                          onClick={() => {
                            // 重新授权绑定既有连接与其原应用，不新建连接、
                            // 不换应用；旧连接缺 appId 时由后端明确拒绝。
                            setConnectTarget({
                              providerId: row.providerId,
                              title: provider.title,
                              appId: row.appId,
                              connectionId: row.connectionId,
                              requestedScopes: connectionScopes(
                                provider,
                                row.enabledOperations,
                                row.grantedScopes,
                                []
                              ),
                              scopeTitles: connectionScopeTitles(provider)
                            });
                          }}
                        >
                          {interfaceCopy('重新授权')}
                        </Button>
                      ) : null}
                      <Button
                        type="text"
                        disabled={
                          saving || row.status === 'revoked' || row.status === 'revoke_pending'
                        }
                        onClick={() => {
                          setDisconnectError('');
                          setNotice('');
                          setPendingDisconnect(row.connectionId);
                        }}
                      >
                        {interfaceCopy('断开')}
                      </Button>
                    </span>
                  </div>
                  {operations && operations.length > 0 ? (
                    <div className="profile-connections-operations">
                      {operations.map((operation) => (
                        <Checkbox
                          key={operation.id}
                          checked={operation.checked}
                          disabled={saving || row.status !== 'active'}
                          onChange={async (event) => {
                            if (mutationLock.current) return;
                            setError(null);
                            setNotice('');
                            // 空列表在读取语义里表示“全部打开”，因此开关永远
                            // 以显式清单提交；清单为空即拒绝本次提交。
                            const allIds = operations!.map((entry) => entry.id);
                            const current =
                              row.enabledOperations.length === 0 ? allIds : row.enabledOperations;
                            const operationId = operation.id;
                            const next = event.target.checked
                              ? [...new Set([...current, operationId])]
                              : current.filter((id) => id !== operationId);
                            if (next.length === 0) {
                              setError(interfaceCopy('至少保留一个已打开的操作。'));
                              return;
                            }
                            mutationLock.current = true;
                            setSaving(true);
                            try {
                              await updateConnectionOperations(row.connectionId, next);
                              setNotice('权限已保存');
                              await refresh();
                            } catch {
                              setError(interfaceCopy('权限保存失败，请重试。'));
                            } finally {
                              mutationLock.current = false;
                              setSaving(false);
                            }
                          }}
                        >
                          {operation.label}
                        </Checkbox>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
            {legacyRows.map((row, index) => {
              const id = typeof row.connectionId === 'string' ? row.connectionId : row.id;
              const provider = providers.data?.providers.find((entry) =>
                entry.connectors.some((connector) => connector.connectorId === row.connectorId)
              );
              const canMigrate =
                !!id &&
                row.visibility === 'personal' &&
                row.status !== 'revoked' &&
                provider?.available &&
                provider.connectors.some(
                  (connector) =>
                    connector.connectorId === row.connectorId &&
                    connector.legacyMigrationAvailable === true
                );
              return (
                <li key={id ?? `legacy-${index}`} className="profile-connections-row">
                  <div className="profile-connections-row-head">
                    <span>
                      {String(
                        row.accountLabel ??
                          row.provider ??
                          provider?.title ??
                          row.connectorId ??
                          interfaceCopy('旧连接')
                      )}
                      <span className="profile-connections-status">
                        {row.status === 'revoked'
                          ? interfaceCopy('已断开')
                          : canMigrate
                            ? interfaceCopy('需要重新授权')
                            : interfaceCopy('旧版')}
                      </span>
                    </span>
                    {canMigrate && provider && id ? (
                      <Button
                        type="text"
                        loading={saving}
                        onClick={async () => {
                          if (mutationLock.current) return;
                          mutationLock.current = true;
                          setSaving(true);
                          setMigrationError(null);
                          try {
                            const result = await migrateLegacyConnection(id);
                            await refresh();
                            if (result.connection.status === 'reauth_required') {
                              setConnectTarget({
                                providerId: provider.providerId,
                                title: provider.title,
                                appId: null,
                                connectionId: result.connection.connectionId,
                                requestedScopes: connectionScopes(
                                  provider,
                                  Array.isArray(row.grantedOperations)
                                    ? row.grantedOperations.filter(
                                        (value): value is string => typeof value === 'string'
                                      )
                                    : []
                                ),
                                scopeTitles: connectionScopeTitles(provider)
                              });
                            }
                          } catch (cause) {
                            setMigrationError({
                              id,
                              message:
                                cause instanceof ApiError &&
                                cause.status >= 200 &&
                                cause.status < 500
                                  ? cause.message
                                  : interfaceCopy('重新授权暂时无法开始，请重试。')
                            });
                          } finally {
                            mutationLock.current = false;
                            setSaving(false);
                          }
                        }}
                      >
                        {interfaceCopy('重新授权')}
                      </Button>
                    ) : null}
                  </div>
                  {migrationError && migrationError.id === id ? (
                    <Alert type="error" title={migrationError.message} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <CustomConnectors
          open={creating}
          onClose={() => setCreating(false)}
          httpProvider={providers.data?.providers.find(
            (entry) => entry.providerId === 'http-request'
          )}
          httpLoading={providers.isLoading}
          onConnected={() => {
            setNotice('服务已连接');
            void refresh();
          }}
        />
      </section>

      <section aria-label={interfaceCopy('可连接的服务')}>
        <h3>{interfaceCopy('可连接的服务')}</h3>
        {providers.isLoading ? (
          <Skeleton loading active>
            <p />
          </Skeleton>
        ) : providers.isError ? (
          <Alert
            type="error"
            title={interfaceCopy(
              providers.error instanceof ApiError && providers.error.status === 403
                ? '没有权限查看可连接的服务。'
                : '可连接的服务暂时无法加载。'
            )}
            action={
              <Button
                type="text"
                loading={providers.isFetching}
                onClick={() => void providers.refetch()}
              >
                {interfaceCopy('重试')}
              </Button>
            }
          />
        ) : serviceProviders.length > 0 ? (
          <ul className="profile-connections-list">
            {serviceProviders.map((entry) => {
              const connected = rows.some((row) => row.providerId === entry.providerId);
              const canChooseApp =
                entry.manifest.applicationRequired !== false &&
                ((entry.personalAppClientTypes?.length ?? 0) > 0 ||
                  apps.data?.apps.some(
                    (app) => app.providerId === entry.providerId && app.status === 'active'
                  ));
              return (
                <li key={entry.providerId} className="profile-connections-row">
                  <div className="profile-connections-row-head">
                    <span>{entry.title}</span>
                    <span className="profile-connections-row-actions">
                      {entry.available || canChooseApp ? (
                        <Button type="text" onClick={() => startConnection(entry)}>
                          {connected ? interfaceCopy('添加连接') : interfaceCopy('连接')}
                        </Button>
                      ) : (
                        <span className="profile-connections-unavailable">
                          {interfaceCopy('此设备不可用')}
                        </span>
                      )}
                    </span>
                  </div>
                  {entry.reason && !canChooseApp ? <p>{entry.reason}</p> : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p>{interfaceCopy('此设备暂无可连接的服务。')}</p>
        )}
      </section>

      <Modal
        title={interfaceCopy('断开服务连接')}
        open={pendingDisconnect !== null}
        overlaySize="compact"
        okText={interfaceCopy('确认断开')}
        cancelText={interfaceCopy('取消')}
        okButtonProps={{ danger: true, 'aria-label': interfaceCopy('确认断开') }}
        confirmLoading={saving}
        cancelButtonProps={{ disabled: saving }}
        closable={!saving}
        keyboard={!saving}
        mask={{ closable: !saving }}
        onCancel={() => {
          if (!saving) setPendingDisconnect(null);
        }}
        onOk={async () => {
          if (!pendingDisconnect || mutationLock.current) return;
          mutationLock.current = true;
          setSaving(true);
          setDisconnectError('');
          try {
            await disconnectConnection(pendingDisconnect);
            setPendingDisconnect(null);
            setNotice('断开请求已提交');
            await refresh();
          } catch {
            setDisconnectError('断开失败，请重试。');
          } finally {
            mutationLock.current = false;
            setSaving(false);
          }
        }}
      >
        <div className="profile-disconnect-confirm">
          <strong>
            {(() => {
              const row = rows.find((entry) => entry.connectionId === pendingDisconnect);
              return (
                row?.displayLabel ||
                providers.data?.providers.find((entry) => entry.providerId === row?.providerId)
                  ?.title ||
                interfaceCopy('此服务')
              );
            })()}
          </strong>
          <p>{interfaceCopy('断开后，KeeCo 将无法通过此连接访问服务。已保存的本机数据不变。')}</p>
          {disconnectError && <Alert type="error" title={interfaceCopy(disconnectError)} />}
        </div>
      </Modal>

      {selection ? (
        <ProviderAppSelectionDialog
          open={selection.open}
          onClose={() => {
            setSelection((current) => (current ? { ...current, open: false } : current));
            // 关闭（含保存期间关闭）后刷新目录：迟到保存或外部变化在重开时可见。
            void client.invalidateQueries({ queryKey: ['connections-v1-apps'] });
          }}
          provider={selection.provider}
          apps={(apps.data?.apps ?? []).filter(
            (app) => app.providerId === selection.provider.providerId
          )}
          appsLoading={apps.isLoading}
          appsError={
            apps.isError ? (apps.error instanceof Error ? apps.error.message : true) : false
          }
          onRetryApps={() => {
            void client.invalidateQueries({ queryKey: ['connections-v1-apps'] });
          }}
          onAppSaved={() => {
            void refresh();
          }}
          onConnect={(appId, authMethod, requestedScopes) => {
            setSelection((current) => (current ? { ...current, open: false } : current));
            setConnectTarget({
              providerId: selection.provider.providerId,
              title: selection.provider.title,
              appId,
              authMethod,
              connectionId: null,
              requestedScopes,
              scopeTitles: connectionScopeTitles(selection.provider)
            });
          }}
        />
      ) : null}

      {connectTarget?.appId && !connectTarget.authMethod ? (
        <Modal
          open
          title={interfaceCopy('连接 {{v0}}', {
            v0: connectTarget.title ?? connectTarget.providerId
          })}
          overlaySize="compact"
          footer={null}
          onCancel={closeConnection}
        >
          <ProviderAuthMethodSelection
            key={JSON.stringify([
              connectTarget.providerId,
              connectTarget.appId,
              connectTarget.connectionId
            ])}
            providerId={connectTarget.providerId}
            appId={connectTarget.appId}
            connectionId={connectTarget.connectionId ?? undefined}
            requestedScopes={connectTarget.requestedScopes}
            scopeTitles={connectTarget.scopeTitles}
            onClose={closeConnection}
            onSelect={(authMethod, requestedScopes) =>
              setConnectTarget((current) =>
                current === connectTarget ? { ...current, authMethod, requestedScopes } : current
              )
            }
          />
        </Modal>
      ) : connectTarget ? (
        <GenericConnectionDialog
          open
          onClose={closeConnection}
          providerId={connectTarget.providerId}
          providerTitle={connectTarget.title}
          requestedScopes={connectTarget.requestedScopes}
          scopeTitles={connectTarget.scopeTitles}
          appId={connectTarget.appId}
          authMethod={connectTarget.authMethod}
          connectionId={connectTarget.connectionId}
          returnToKind="settings"
          onConnected={() => {
            setNotice('服务已连接');
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}
