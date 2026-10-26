import { Monitor, Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import { useConnections } from '../../shared/host/connectionsStatus';

export function MobileHomeDevices() {
  useInterfaceLanguage();
  const { status } = useAuth();
  const available = status === 'authenticated' && !hasMobileNativeCarrier();
  const connections = useConnections(available);
  const devices = available
    ? (connections.data?.rows.filter(
        (row) =>
          ['desktop', 'mobile', 'device'].includes(row.view.peerKind) &&
          !['revoked', 'expired'].includes(row.status)
      ) ?? [])
    : [];
  if (!devices.length) return null;
  return (
    <nav className="mobile-home-devices" aria-label={interfaceCopy('设备')}>
      {devices.map((device) => {
        const Icon = device.view.peerKind === 'mobile' ? Smartphone : Monitor;
        return (
          <Link key={device.id} to="/profile/connections" title={device.summary.label}>
            <Icon size={18} aria-hidden />
            <span>{device.view.peerLabel}</span>
            <small>
              {interfaceCopy(
                device.status === 'active'
                  ? '已连接'
                  : device.status === 'pending'
                    ? '待确认'
                    : '不稳定'
              )}
            </small>
          </Link>
        );
      })}
    </nav>
  );
}
