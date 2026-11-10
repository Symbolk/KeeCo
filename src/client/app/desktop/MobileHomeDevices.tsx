import { Button } from '@keeco/components/basic';
import { Monitor, Plus, Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRemoteSessionGroups } from '../session/useRemoteSessionGroups';

export function MobileHomeDevices({
  selected = '',
  onSelect
}: {
  selected?: string;
  onSelect?: (deviceId: string) => void;
}) {
  useInterfaceLanguage();
  const query = useRemoteSessionGroups();
  if (!query.enabled) return null;
  return (
    <nav className="mobile-home-devices" aria-label={interfaceCopy('设备')}>
      <Button htmlType="button" aria-pressed={!selected} onClick={() => onSelect?.('')}>
        <Smartphone size={18} aria-hidden />
        {interfaceCopy('本机')}
      </Button>
      {query.data?.groups.map((device) => (
        <Button
          htmlType="button"
          key={device.deviceId}
          aria-pressed={selected === device.deviceId}
          onClick={() => onSelect?.(device.deviceId)}
        >
          <Monitor size={18} aria-hidden />
          <span>{device.label}</span>
          {device.state !== 'available' && <small>{interfaceCopy('不可达')}</small>}
        </Button>
      ))}
      {query.isLoading && <span role="status">{interfaceCopy('读取设备…')}</span>}
      {query.isError && (
        <Button htmlType="button" onClick={() => void query.refetch()}>
          {interfaceCopy('设备读取失败，重试')}
        </Button>
      )}
      <Link to="/profile/devices">
        <Plus size={18} aria-hidden />
        {interfaceCopy('连接设备')}
      </Link>
    </nav>
  );
}
