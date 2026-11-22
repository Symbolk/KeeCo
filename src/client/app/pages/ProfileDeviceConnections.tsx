import { LocalPeerConnections } from '@keeco/plugins/connections/client/LocalPeerConnections';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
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
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [connectOnOpen] = useState(() => params.get('connect') === '1');
  useEffect(() => {
    if (!params.has('connect')) return;
    const next = new URLSearchParams(params);
    next.delete('connect');
    setParams(next, { replace: true, state: location.state });
  }, [params, setParams, location.state]);
  return (
    <section
      className="connection-sources profile-device-connections"
      aria-label={copy('设备连接')}
    >
      {user?.kind === 'local-owner' ? (
        <LocalPeerConnections
          connectOnOpen={connectOnOpen}
          unavailableAction={
            <Link className="native-link-shortcut" to={nativeLinkSettings('device-link')}>
              {copy('启用设备连接')}
            </Link>
          }
        />
      ) : (
        <Link className="native-link-shortcut" to={nativeLinkSettings('device-link')}>
          <MonitorSmartphone size={20} />
          <span>{copy('KeeCo 设备连接')}</span>
          <ChevronRight size={16} />
        </Link>
      )}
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
