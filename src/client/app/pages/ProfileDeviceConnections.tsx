import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ProfileConnectionsSection.css';
import { LocalPeerConnections } from '@keeco/plugins/builtin/connections/client/LocalPeerConnections';
import { ProfileUnifiedConnection } from './ProfileUnifiedConnection';

/** Device/account settings exclude external-service accounts, which belong to plugin details. */
export default function ProfileDeviceConnections() {
  useInterfaceLanguage();
  return (
    <section className="connection-sources" aria-label={interfaceCopy('设备连接')}>
      <LocalPeerConnections />
      <ProfileUnifiedConnection devicesOnly />
    </section>
  );
}
