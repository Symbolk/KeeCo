import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Modal, copyTextToClipboard } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { Cloud, Copy, Link2 } from 'lucide-react';
import './ProfileConnectionsSection.css';
import { LocalDeviceAuthorization } from './LocalDeviceAuthorization';
import { ConnectedEnterpriseCards } from './ConnectedEnterpriseCards';

export const accountConnectionQueryKey = ['account-connection'];
export interface AccountConnectionView {
  mode: 'local' | 'cloud';
  connections: {
    id: string;
    accountId: string;
    deviceId: string | null;
    name?: string;
    baseUrl: string;
    state: string;
    availability: string;
    enterprises?: { id: string; name: string }[];
  }[];
}
export function useAccountConnection() {
  return useQuery({
    queryKey: accountConnectionQueryKey,
    queryFn: () => apiRequest<AccountConnectionView>('/api/v1/account/connection'),
    retry: false,
    refetchInterval: 15_000
  });
}

export function ProfileUnifiedConnection({ compact = false }: { compact?: boolean }) {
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
          (query.queryKey[0] === 'self' && query.queryKey[1] === 'models')
      })
    ]);
  };
  if (query.isPending) return <p role="status">正在读取账号连接…</p>;
  if (query.isError)
    return (
      <Alert
        type="warning"
        title="账号连接状态暂不可用"
        action={
          <Button type="text" onClick={() => void query.refetch()}>
            重试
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
            <strong>{cloud ? connection.name || 'KeeCo 本地设备' : 'KeeCo 统一账号'}</strong>
            <small>{cloud ? '已授权的本地应用' : '此设备可使用以下企业资源'}</small>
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
              ? '已撤销'
              : connection.state === 'revocation_pending'
                ? '撤销待确认'
                : connection.state === 'connecting'
                  ? '待完成'
                  : connection.availability === 'available'
                    ? '已连接'
                    : '暂不可用'}
          </span>
        </div>
      )}
      {!cloud && <ConnectedEnterpriseCards connection={connection} />}
      {connection.state === 'connected' && (
        <Button
          type="text"
          href={`${connection.baseUrl}/enterprise/authorizations${connection.deviceId ? `?deviceId=${encodeURIComponent(connection.deviceId)}` : ''}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          查看与管理企业授权
        </Button>
      )}
      {!compact && (
        <div className="account-connection-footer">
          <p role="status">
            {connection.state === 'revoked'
              ? '设备授权已撤销，本地使用不受影响'
              : connection.state === 'revocation_pending'
                ? '本机访问已停止，等待云端确认撤销'
                : connection.state === 'connecting'
                  ? '连接尚未完成，请撤销后重新授权'
                  : connection.availability !== 'available'
                    ? '暂时无法核验远端授权，请检查网络或在 Web 查看设备状态'
                    : '个人资料与聊天记录保存在本机'}
          </p>
          {connection.state !== 'revoked' && (
            <Button
              type="text"
              onClick={() => {
                setNotice('');
                setRevokeId(connection.id);
              }}
            >
              {connection.state === 'revocation_pending' ? '重试云端撤销' : '撤销此设备连接'}
            </Button>
          )}
        </div>
      )}
      {!compact && (
        <details className="account-connection-details">
          <summary>{cloud ? '设备详情' : '连接详情'}</summary>
          <div className="account-connection-facts">
            <span>账号 ID</span>
            <code>{connection.accountId}</code>
            <Button
              type="text"
              aria-label="复制账号 ID"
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
            设备 ID：<code>{connection.deviceId}</code>
          </p>
          <p>
            服务地址：<span>{connection.baseUrl}</span>
          </p>
        </details>
      )}
    </article>
  );
  return (
    <section className="account-connection" aria-label="统一账号连接">
      {cloud && (
        <Button type="text" href="/enterprise/authorizations">
          我的企业授权
        </Button>
      )}
      <header className="account-connection-heading">
        <h3>{cloud ? '授权本地设备' : compact ? '企业授权' : '连接的账号'}</h3>
        {compact && current.length > 0 && (
          <Link className="profile-link" to="/profile/connections">
            管理连接
          </Link>
        )}
        {(cloud || current.length === 0) &&
          (cloud ? (
            <Button type="text" href="/device/authorize" icon={<Link2 size={16} />}>
              授权一台本地设备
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
              {history.length ? '重新连接账号' : '连接统一账号'}
            </Button>
          ))}
      </header>
      {(cloud || current.length === 0) && (
        <p className="account-connection-intro">
          {cloud
            ? '本地应用通过你的 Web 授权使用同一账号。企业资源仍按成员授权校验，设备不会获得管理权限。'
            : '连接后可使用账号获授权的企业资源。本机资料、会话、历史额度和用量保留原样，不自动上传或迁移。'}
        </p>
      )}
      {error && <Alert type="error" title={error} />}
      {notice && <Alert type="success" title={notice} />}
      {current.map(renderConnection)}
      {history.length > 0 && (
        <details className="account-connection-history">
          <summary>已撤销的设备 · {history.length}</summary>
          {history.map(renderConnection)}
        </details>
      )}
      <Modal
        title="撤销此设备连接"
        open={revokeId !== null}
        overlaySize="standard"
        footer={null}
        onCancel={() => {
          if (!busy) setRevokeId(null);
        }}
      >
        <p>
          将停止所选设备使用该账号的远端资源，并撤销云端设备授权。本机资料、历史额度和用量保留；企业成员关系和其他设备不受影响。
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
          确认撤销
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
