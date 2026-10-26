import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { RepositoryBrowserDialog } from '../../shared/connections/RepositoryBrowserDialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@keeco/shared/api/client';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import {
  ConnectServiceForm,
  type ServiceCredentialTarget
} from '../../shared/connections/ConnectServiceForm';
import { Alert, App, Button, Empty, Skeleton, Modal } from '@keeco/components/basic';
import {
  Box,
  Cloud,
  Laptop,
  Link2,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
  type LucideIcon
} from 'lucide-react';
import { useState } from 'react';
import {
  peerKindLabel,
  type ConnectionStatus,
  type PeerKind
} from '../../shared/host/connectionView';
import { useConnections } from '../../shared/host/connectionsStatus';
import './ProfileConnectionsSection.css';
import { LocalPeerConnections } from './LocalPeerConnections';
import { ProfileUnifiedConnection } from './ProfileUnifiedConnection';

const PEER_ICON: Record<PeerKind, LucideIcon> = {
  desktop: Laptop,
  web: Monitor,
  cloud: Cloud,
  mobile: Smartphone,
  device: Box,
  service: Link2
};

/** Short chip word; the row body carries the full sentence. */
function statusWord(status: ConnectionStatus, scopes: readonly string[]): string {
  switch (status) {
    case 'active':
      return scopes.length === 0 ? '未授权用途' : '可用';
    case 'pending':
      return '待确认';
    case 'degraded':
      return '不稳定';
    case 'revoked':
      return '已撤销';
    case 'expired':
      return '已过期';
    default:
      return '未知';
  }
}

function PeerIcon({ kind }: { kind: PeerKind }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const Icon = PEER_ICON[kind];
  return <Icon size={22} strokeWidth={1.5} aria-hidden />;
}

/**
 * U01/U03 product surface: every source this host knows about, each with its
 * own origin label, on one page. The first row is always the local default —
 * it exists without any pairing and must never look like a remote source.
 * Paired rows come verbatim from `GET /api/v1/connections`; nothing here is
 * inferred, and no scope is invented for a device credential that carries none.
 */
export default function ProfileConnectionsSection() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const query = useConnections(true);
  const client = useQueryClient();
  const [connectOpen, setConnectOpen] = useState(false);
  const [credentialTarget, setCredentialTarget] = useState<ServiceCredentialTarget>();
  const [connectBusy, setConnectBusy] = useState(false);
  const [repositoriesOpen, setRepositoriesOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const catalog = useQuery({
    queryKey: ['connections-catalog'],
    retry: false,
    queryFn: () =>
      apiRequest<{ connectors: { connectorId: string; kind: string }[] }>('/api/v1/connectors')
  });
  const disconnect = async (id: string) => {
    await apiRequest(`/api/v1/connections/${encodeURIComponent(id)}/disconnect`, {
      method: 'POST',
      body: {}
    });
    await Promise.all([
      client.invalidateQueries({ queryKey: ['connections-view'] }),
      client.invalidateQueries({ queryKey: ['agent-connector-accounts'] }),
      client.invalidateQueries({ queryKey: ['repository-connections'] })
    ]);
    message.success('连接已断开');
  };
  const display = query.data;
  const historyCount = display?.rows.filter((row) => row.status === 'revoked').length ?? 0;
  const degradedCount = display?.rows.filter((row) => row.status === 'degraded').length ?? 0;
  const { message } = App.useApp();

  return (
    <section className="connection-sources" aria-label={interfaceCopy('连接来源')}>
      <header className="connection-sources-heading">
        <div className="connection-sources-actions">
          {catalog.data?.connectors.some((item) =>
            ['http-request', 'github', 'gitee'].includes(item.connectorId)
          ) && (
            <Button
              type="text"
              icon={<Link2 size={16} />}
              onClick={() => {
                setCredentialTarget(undefined);
                setConnectOpen(true);
              }}
            >
              {interfaceCopy('连接服务')}
            </Button>
          )}
          {catalog.data?.connectors.some((item) =>
            ['github', 'gitee'].includes(item.connectorId)
          ) && (
            <Button type="text" onClick={() => setRepositoriesOpen(true)}>
              {interfaceCopy('代码仓库')}
            </Button>
          )}
          <Button
            type="text"
            icon={<RefreshCw size={16} />}
            loading={query.isFetching}
            onClick={() => {
              void query.refetch();
              void catalog.refetch();
            }}
          >
            {interfaceCopy('刷新')}
          </Button>
        </div>
      </header>
      <RepositoryBrowserDialog open={repositoriesOpen} onClose={() => setRepositoriesOpen(false)} />
      <Modal
        title={
          credentialTarget
            ? interfaceCopy('重新授权 {{v0}}', { v0: credentialTarget.accountLabel })
            : interfaceCopy('连接服务')
        }
        open={connectOpen}
        onCancel={() => {
          if (!connectBusy) setConnectOpen(false);
        }}
        closable={!connectBusy}
        mask={{ closable: !connectBusy }}
        footer={null}
        overlaySize="compact"
        destroyOnHidden
      >
        <ConnectServiceForm
          showTitle={false}
          connection={credentialTarget}
          onBusyChange={setConnectBusy}
          onConnected={() => setConnectOpen(false)}
        />
      </Modal>
      {catalog.isError && (
        <Alert
          type="error"
          title={interfaceCopy('无法读取可连接的服务。')}
          action={
            <Button type="text" loading={catalog.isFetching} onClick={() => void catalog.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      {query.isError && (
        <Alert
          type="error"
          showIcon
          title={interfaceCopy('连接来源暂时无法加载')}
          description={query.error.message}
          action={
            <Button type="text" onClick={() => void query.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      <ProfileUnifiedConnection />
      <LocalPeerConnections />
      {query.isPending ? (
        <Skeleton active paragraph={{ rows: 5 }} />
      ) : (
        display && (
          <>
            <div className="connection-sources-summary" role="status">
              <span>
                <Wifi size={16} aria-hidden />
                <b>{display.activeCount}</b>
                {interfaceCopy(' 个来源可用')}
              </span>
              <span>
                {interfaceCopy('共 ')}
                <b>{display.total}</b>
                {interfaceCopy(' 个来源')}
              </span>
            </div>
            {degradedCount > 0 && (
              <Alert
                className="connection-sources-failure"
                type="warning"
                showIcon
                title={interfaceCopy('{{v0}} 个当前来源连接不稳定', { v0: degradedCount })}
                description={interfaceCopy('仅影响对应来源；其他连接和本机使用不受影响。')}
              />
            )}
            <ul className="connection-sources-list">
              <li className="connection-source" aria-label={interfaceCopy('本机')}>
                <span className="connection-source-icon">
                  <ShieldCheck size={22} strokeWidth={1.5} aria-hidden />
                </span>
                <div className="connection-source-body">
                  <strong>{interfaceCopy('本机（当前设备）')}</strong>
                </div>
                <span className="connection-source-status" data-tone="ready">
                  <i aria-hidden />
                  {interfaceCopy('可用')}
                </span>
              </li>
              {display.rows
                .filter((row) => showHistory || row.status !== 'revoked')
                .map((row) => (
                  <li
                    key={row.id}
                    className="connection-source"
                    aria-label={`${peerKindLabel(row.view.peerKind)} ${row.view.peerLabel}`}
                  >
                    <span className="connection-source-icon">
                      <PeerIcon kind={row.view.peerKind} />
                    </span>
                    <div className="connection-source-body">
                      <strong>
                        {peerKindLabel(row.view.peerKind)}「{row.view.peerLabel}」
                      </strong>
                      <small>{row.summary.detail}</small>
                    </div>
                    <span className="connection-source-status" data-tone={row.summary.tone}>
                      <i aria-hidden />
                      {statusWord(row.status, row.view.scopes)}
                    </span>
                    {(() => {
                      const connection = display.connections.find(
                        (item) => item.connectionId === row.id
                      );
                      if (
                        connection?.kind !== 'service' ||
                        connection.status === 'revoked' ||
                        !['github', 'gitee'].includes(connection.connectorId)
                      )
                        return null;
                      return (
                        <Button
                          type="text"
                          onClick={() => {
                            setCredentialTarget({
                              connectionId: connection.connectionId,
                              provider: connection.connectorId as 'github' | 'gitee',
                              accountLabel: connection.accountLabel
                            });
                            setConnectOpen(true);
                          }}
                        >
                          {interfaceCopy('重新授权')}
                        </Button>
                      );
                    })()}
                    {row.view.peerKind === 'service' && row.status !== 'revoked' && (
                      <ConfirmActionButton
                        type="text"
                        aria-label={interfaceCopy('断开 {{v0}}', { v0: row.view.peerLabel })}
                        confirmTitle={`断开「${row.view.peerLabel}」？`}
                        confirmContent="之后的任务将无法使用这项服务连接。其他连接和本机数据不受影响。"
                        onConfirm={() => disconnect(row.id)}
                      >
                        {interfaceCopy('断开连接')}
                      </ConfirmActionButton>
                    )}
                  </li>
                ))}
            </ul>
            {historyCount > 0 && (
              <Button
                type="text"
                className="connection-history-toggle"
                aria-expanded={showHistory}
                onClick={() => setShowHistory(!showHistory)}
              >
                {showHistory
                  ? interfaceCopy('收起历史来源')
                  : interfaceCopy('查看已撤销的来源 · {{v0}}', { v0: historyCount })}
              </Button>
            )}
            {display.total === 0 && (
              <div className="connection-sources-empty">
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={interfaceCopy('尚未连接其他服务')}
                />
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}
