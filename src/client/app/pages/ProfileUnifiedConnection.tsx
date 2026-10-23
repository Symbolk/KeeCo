import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Modal, copyTextToClipboard } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { Cloud, Copy, Link2 } from 'lucide-react';
import './ProfileConnectionsSection.css';
import { LocalDeviceAuthorization } from './LocalDeviceAuthorization';
import { ConnectedEnterpriseCards } from './ConnectedEnterpriseCards';

export {
  useAccountConnection,
  type AccountConnectionView
} from '../../shared/hooks/useAccountConnection';
import {
  accountConnectionQueryKey,
  useAccountConnection,
  type AccountConnectionView
} from '../../shared/hooks/useAccountConnection';

export function ProfileUnifiedConnection({ compact = false }: { compact?: boolean }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const query = useAccountConnection();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revokeId, setRevokeId] = useState<string | null>(null);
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
  if (query.isPending) return <p role="status">{interfaceCopy('正在读取账号连接…')}</p>;
  if (query.isError)
    return (
      <Alert
        type="warning"
        title={interfaceCopy('账号连接状态暂不可用')}
        action={
          <Button type="text" onClick={() => void query.refetch()}>
            {interfaceCopy('重试')}
          </Button>
        }
      />
    );
  const cloud = query.data.mode === 'cloud';
  const current = query.data.connections.filter((connection) => connection.state !== 'revoked');
  const history = query.data.connections.filter((connection) => connection.state === 'revoked');
  const renderConnection = (connection: AccountConnectionView['connections'][number]) => (
    <article className="account-connection-card" key={connection.id}>
      {!compact && (
        <div className="account-connection-card-heading">
          <span className="connection-source-icon">
            <Cloud size={20} aria-hidden />
          </span>
          <div className="connection-source-body">
            <strong>
              {cloud
                ? connection.name || interfaceCopy('KeeCo 本地设备')
                : interfaceCopy('KeeCo 统一账号')}
            </strong>
            <small>
              {cloud
                ? interfaceCopy('已授权的本地应用')
                : interfaceCopy('此设备可使用以下企业资源')}
            </small>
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
      {!cloud && <ConnectedEnterpriseCards connection={connection} />}
      {!compact && (
        <div className="account-connection-footer">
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
                : interfaceCopy('撤销此设备连接')}
            </Button>
          )}
        </div>
      )}
      {!compact && (
        <details className="account-connection-details">
          <summary>{cloud ? interfaceCopy('设备详情') : interfaceCopy('连接详情')}</summary>
          <div className="account-connection-facts">
            <span>{interfaceCopy('账号 ID')}</span>
            <code>{connection.accountId}</code>
            <Button
              type="text"
              aria-label={interfaceCopy('复制账号 ID')}
              icon={<Copy size={14} />}
              onClick={() =>
                void run(async () => {
                  if (!(await copyTextToClipboard(connection.accountId)))
                    throw new Error('复制失败');
                  setNotice('账号 ID 已复制');
                })
              }
            />
          </div>
          <p>
            {interfaceCopy('设备 ID：')}
            <code>{connection.deviceId}</code>
          </p>
          <p>
            {interfaceCopy('服务地址：')}
            <span>{connection.baseUrl}</span>
          </p>
        </details>
      )}
    </article>
  );
  return (
    <section className="account-connection" aria-label={interfaceCopy('统一账号连接')}>
      <header className="account-connection-heading">
        <h3>
          {cloud
            ? interfaceCopy('授权本地设备')
            : compact
              ? interfaceCopy('企业连接')
              : interfaceCopy('连接的账号')}
        </h3>
        {compact && current.length > 0 && (
          <Link className="profile-link" to="/profile/connections">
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
              {history.length ? interfaceCopy('重新连接账号') : interfaceCopy('连接统一账号')}
            </Button>
          ))}
      </header>
      {(cloud || current.length === 0) && (
        <p className="account-connection-intro">
          {cloud
            ? interfaceCopy(
                '本地应用通过你的 Web 授权使用同一账号。企业资源仍按成员授权校验，设备不会获得管理权限。'
              )
            : interfaceCopy(
                '连接后可使用账号获授权的企业资源。本机资料、会话、历史额度和用量保留原样，不自动上传或迁移。'
              )}
        </p>
      )}
      {error && <Alert type="error" title={error} />}
      {notice && <Alert type="success" title={notice} />}
      {current.map(renderConnection)}
      {history.length > 0 && (
        <details className="account-connection-history">
          <summary>
            {interfaceCopy('已撤销的设备 · ')}
            {history.length}
          </summary>
          {history.map(renderConnection)}
        </details>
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
    </section>
  );
}
