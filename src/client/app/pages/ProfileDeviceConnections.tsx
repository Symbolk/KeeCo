import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Alert, Button, Skeleton } from '@keeco/components/basic';
import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useConnections } from '../../shared/host/connectionsStatus';
import './ProfileConnectionsSection.css';
import { LocalPeerConnections } from './LocalPeerConnections';
import { ProfileUnifiedConnection } from './ProfileUnifiedConnection';
import { SystemScanButton } from '../../shared/scan/SystemScanDialog';
import { useAccountConnection } from '../../shared/hooks/useAccountConnection';

/** Device/account settings exclude external-service accounts, which belong to plugin details. */
export default function ProfileDeviceConnections() {
  useInterfaceLanguage();
  const query = useConnections(true);
  const account = useAccountConnection();
  const devices = query.data?.rows.filter((row) => row.view.peerKind !== 'service') ?? [];
  return (
    <section className="connection-sources" aria-label={interfaceCopy('设备连接')}>
      <header className="connection-sources-heading">
        <h2>{interfaceCopy('设备连接')}</h2>
        <Link to="/profile">{interfaceCopy('我的 KeeCo')}</Link>
        {account.data?.mode !== 'cloud' && <SystemScanButton />}
        <Button
          type="text"
          icon={<RefreshCw size={16} />}
          loading={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {interfaceCopy('刷新')}
        </Button>
      </header>
      <ProfileUnifiedConnection />
      <LocalPeerConnections />
      {query.isError ? (
        <Alert
          type="error"
          title={interfaceCopy('设备连接暂时无法加载')}
          action={
            <Button type="text" onClick={() => void query.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      ) : query.isPending ? (
        <Skeleton active paragraph={{ rows: 3 }} />
      ) : (
        <ul className="connection-sources-list">
          {devices.map((row) => (
            <li key={row.id} className="connection-source">
              <div className="connection-source-body">
                <strong>{row.view.peerLabel}</strong>
                <small>{row.summary.detail}</small>
              </div>
              <span className="connection-source-status" data-tone={row.summary.tone}>
                {row.summary.label}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
