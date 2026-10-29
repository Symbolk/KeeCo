import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Modal } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { Building2, Cloud, Link2 } from 'lucide-react';
import './ProfileConnectionsSection.css';
import { LocalDeviceAuthorization } from './LocalDeviceAuthorization';
import { ConnectedEnterpriseCards } from './ConnectedEnterpriseCards';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import { DeviceSessionGrants } from './DeviceSessionGrants';
import { AccountConnectionCode } from './AccountConnectionCode';

export {
  useAccountConnection,
  type AccountConnectionView
} from '../../shared/hooks/useAccountConnection';
import {
  accountConnectionQueryKey,
  useAccountConnection,
  type AccountConnectionView
} from '../../shared/hooks/useAccountConnection';

export function ProfileUnifiedConnection({
  compact = false,
  summary = false,
  devicesOnly = false
}: {
  compact?: boolean;
  summary?: boolean;
  devicesOnly?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const query = useAccountConnection();
  const native = hasMobileNativeCarrier();
  const client = useQueryClient();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [sessionDevice, setSessionDevice] = useState<{ id: string; name: string } | null>(null);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: accountConnectionQueryKey }),
      client.invalidateQueries({
        predicate: (query) =>
          query.queryKey.includes('default-model') ||
          query.queryKey[0] === 'peer-session-navigation' ||
          (query.queryKey[0] === 'self' && query.queryKey[1] === 'models') ||
          // First-use readiness: a just-authorized (or revoked) enterprise
          // connection changes the authorized execution catalog AND the
          // agent/runtime availability projections — the mounted
          // runtime-modes and agent-center views must re-read immediately,
          // not wait out their 30s staleTime. The SAME shared query keys the
          // hooks own; there is no second mobile cache to clear.
          (query.queryKey[0] === 'tenant' && query.queryKey[1] === 'runtimeModes') ||
          (query.queryKey[0] === 'self' &&
            query.queryKey[1] === 'agentCenter' &&
            query.queryKey[2] === 'agents')
      })
    ]);
  };
  if (query.isPending) return <p role="status">{interfaceCopy('正在读取连接…')}</p>;
  if (query.isError)
    return (
      <Alert
        type="warning"
        title={interfaceCopy('连接暂时无法加载')}
        action={
          <Button type="text" onClick={() => void query.refetch()}>
            {interfaceCopy('重试')}
          </Button>
        }
      />
    );
  const cloud = query.data.mode === 'cloud';
  if (devicesOnly && !cloud) return null;
  const current = query.data.connections.filter((connection) => connection.state !== 'revoked');
  const history = query.data.connections.filter((connection) => connection.state === 'revoked');
  const renderConnection = (connection: AccountConnectionView['connections'][number]) => (
    <article
      className={summary ? 'account-connection-row' : 'account-connection-card'}
      key={connection.id}
    >
      {!compact && !summary && (
        <div className="account-connection-card-heading">
          <span className="connection-source-icon">
            <Cloud size={20} aria-hidden />
          </span>
          <div className="connection-source-body">
            <strong>
              {cloud
                ? connection.name || interfaceCopy('KeeCo 本地设备')
                : connection.enterprises?.map((enterprise) => enterprise.name).join('、') ||
                  new URL(connection.baseUrl).host}
            </strong>
            {!cloud && <small>{connection.baseUrl}</small>}
          </div>
          <span
            className="connection-source-status"
            data-tone={
              connection.state === 'connected' && connection.availability === 'available'
                ? 'ready'
                : 'offline'
            }
          >
            <i aria-hidden />
            {connection.state === 'revoked'
              ? interfaceCopy('已撤销')
              : connection.state === 'revocation_pending'
                ? interfaceCopy('撤销待确认')
                : connection.state === 'connecting'
                  ? interfaceCopy('待完成')
                  : connection.availability === 'available'
                    ? interfaceCopy('已连接')
                    : interfaceCopy('暂不可用')}
          </span>
        </div>
      )}
      {summary && !cloud && (
        <div className="profile-enterprise-summary">
          <Building2 size={22} aria-hidden />
          <div>
            {(connection.enterprises?.length
              ? connection.enterprises
              : [{ id: connection.id, name: connection.baseUrl }]
            ).map((enterprise) => (
              <strong key={enterprise.id}>{enterprise.name}</strong>
            ))}
            <span
              className="profile-enterprise-state"
              data-connected={
                (connection.state === 'connected' && connection.availability === 'available') ||
                undefined
              }
            >
              {interfaceCopy(
                connection.state === 'revoked'
                  ? '已断开'
                  : connection.state === 'revocation_pending'
                    ? '断开待确认'
                    : connection.state !== 'connected'
                      ? '连接未完成'
                      : connection.availability !== 'available'
                        ? '暂不可用'
                        : connection.enterprises?.length
                          ? '已连接'
                          : '账号已连接，尚未加入企业'
              )}
            </span>
          </div>
          <Button
            type="text"
            aria-expanded={expanded === connection.id}
            onClick={() => setExpanded(expanded === connection.id ? null : connection.id)}
          >
            {interfaceCopy(expanded === connection.id ? '收起' : '管理')}
          </Button>
        </div>
      )}
      {!cloud && (!summary || expanded === connection.id) && (
        <ConnectedEnterpriseCards connection={connection} />
      )}
      {(summary ? expanded === connection.id : !compact || native) && (
        <div className="account-connection-footer">
          {cloud && connection.state === 'connected' && (
            <Button
              type="text"
              onClick={() =>
                setSessionDevice({
                  id: connection.deviceId!,
                  name: connection.name || interfaceCopy('KeeCo 本地设备')
                })
              }
            >
              {interfaceCopy('会话授权')}
            </Button>
          )}
          {(connection.state !== 'connected' || connection.availability !== 'available') && (
            <p role="status">
              {connection.state === 'revoked'
                ? interfaceCopy('设备授权已撤销，本地使用不受影响')
                : connection.state === 'revocation_pending'
                  ? interfaceCopy('本机访问已停止，等待云端确认撤销')
                  : connection.state === 'connecting'
                    ? interfaceCopy('连接尚未完成，请撤销后重新授权')
                    : connection.availability !== 'available'
                      ? interfaceCopy('暂时无法核验远端授权，请检查网络或在 Web 查看设备状态')
                      : interfaceCopy('个人资料与聊天记录保存在本机')}
            </p>
          )}
          {connection.state !== 'revoked' && (
            <Button
              type="text"
              onClick={() => {
                setNotice('');
                setRevokeId(connection.id);
              }}
            >
              {connection.state === 'revocation_pending'
                ? interfaceCopy('重试云端撤销')
                : interfaceCopy(summary ? '断开此设备连接' : '撤销此设备连接')}
            </Button>
          )}
        </div>
      )}
    </article>
  );
  return (
    <section className="account-connection" aria-label={interfaceCopy('服务连接')}>
      {!summary && (
        <header className="account-connection-heading">
          {!compact && (
            <h2>
              {cloud
                ? interfaceCopy('授权本地设备')
                : compact
                  ? interfaceCopy('企业连接')
                  : interfaceCopy('连接的服务')}
            </h2>
          )}
          {compact && !native && current.length > 0 && (
            <Link className="profile-link" to="/profile/devices">
              {interfaceCopy('管理连接')}
            </Link>
          )}
          {(cloud || current.length === 0) &&
            (cloud ? (
              <Button type="text" href="/device/authorize" icon={<Link2 size={16} />}>
                {interfaceCopy('授权一台本地设备')}
              </Button>
            ) : (
              <Button
                type="text"
                icon={<Link2 size={16} />}
                onClick={() => {
                  setOpen(true);
                  setError('');
                  setNotice('');
                }}
              >
                {history.length ? interfaceCopy('连接服务') : interfaceCopy('连接服务')}
              </Button>
            ))}
        </header>
      )}
      {summary && current.length === 0 && <p>{interfaceCopy('尚未连接企业')}</p>}
      {cloud && <AccountConnectionCode />}
      {error && <Alert type="error" title={error} />}
      {notice && <Alert type="success" title={notice} />}
      {current.map(renderConnection)}
      {history.length > 0 && (
        <Disclosure className="account-connection-history">
          <Disclosure.Summary>
            {interfaceCopy('已撤销的设备 · ')}
            {history.length}
          </Disclosure.Summary>
          {history.map(renderConnection)}
        </Disclosure>
      )}
      <Modal
        title={interfaceCopy('撤销此设备连接')}
        open={revokeId !== null}
        overlaySize="standard"
        footer={null}
        onCancel={() => {
          if (!busy) setRevokeId(null);
        }}
      >
        <p>
          {interfaceCopy(
            '将停止所选设备使用该账号的远端资源，并撤销云端设备授权。本机资料、历史额度和用量保留；企业成员关系、管理员分配的权限和其他设备不受影响。'
          )}
        </p>
        <Button
          type="text"
          loading={busy}
          onClick={() =>
            void run(async () => {
              await apiRequest(
                `/api/v1/account/${cloud ? 'device-access' : 'connection'}/${revokeId}/revoke`,
                { method: 'POST' }
              );
              setRevokeId(null);
              await refresh();
            })
          }
        >
          {interfaceCopy('确认撤销')}
        </Button>
      </Modal>
      <LocalDeviceAuthorization
        open={open}
        initialOrigin={query.data.connections[0]?.baseUrl ?? ''}
        onClose={() => setOpen(false)}
        onConnected={() => {
          setOpen(false);
          setNotice('');
          void refresh();
        }}
      />
      {cloud && (
        <DeviceSessionGrants device={sessionDevice} onClose={() => setSessionDevice(null)} />
      )}
    </section>
  );
}
