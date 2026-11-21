import { Link } from 'react-router-dom';
import { Building2, ChevronRight, MonitorSmartphone } from 'lucide-react';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import './ProfileConnectionsSection.css';

export function nativeLinkSettings(key: 'enterprise-link' | 'device-link') {
  return '/settings/capabilities/plugins?plugin=' + encodeURIComponent('@keeco/plugins/' + key);
}

/** Bookmarks and account settings open the owning plugin, without a second pairing flow. */
export default function ProfileDeviceConnections() {
  const { user } = useAuth();
  return (
    <section className="connection-sources" aria-label={copy('设备连接')}>
      <Link className="native-link-shortcut" to={nativeLinkSettings('device-link')}>
        <MonitorSmartphone size={20} />
        <span>{copy('KeeCo 设备连接')}</span>
        <ChevronRight size={16} />
      </Link>
      {user?.kind === 'local-owner' && (
        <Link className="native-link-shortcut" to={nativeLinkSettings('enterprise-link')}>
          <Building2 size={20} />
          <span>{copy('KeeCo 企业连接')}</span>
          <ChevronRight size={16} />
        </Link>
      )}
    </section>
  );
}
