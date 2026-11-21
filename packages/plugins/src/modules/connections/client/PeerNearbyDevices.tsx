import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  DeviceDiscoveryCandidate,
  DeviceDiscoveryResult,
  HostNetworkAddress,
  PeerConnectionsStatus,
  PeerNearbyIdentification
} from '@keeco/contracts';
import { Alert, Button, ProductStatus, Select } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import './LocalPeerConnections.css';

const discoveryRequest = <T,>(action: 'interfaces' | 'scan', body: unknown = {}) =>
  apiRequest<T>(`/api/v1/connectors/devices/discovery/${action}`, { method: 'POST', body });

/** Candidates carry no identity: only the pinned-certificate probe in
 * nearby-verify may claim a device is already paired. */
export function PeerNearbyDevices({
  status,
  busy,
  onInvite,
  onJoin,
  onPairUpdated
}: {
  status: PeerConnectionsStatus;
  busy: boolean;
  onInvite(): void;
  onJoin(): void;
  onPairUpdated(): void;
}) {
  const interfaces = useQuery({
    queryKey: ['peer-discovery-interfaces'],
    queryFn: () => discoveryRequest<{ addresses: HostNetworkAddress[] }>('interfaces'),
    retry: false
  });
  const available = (interfaces.data?.addresses ?? []).filter(
    (address) => address.discoveryAvailable
  );
  const [interfaceAddress, setInterfaceAddress] = useState('');
  useEffect(() => {
    if (interfaceAddress || !available.length) return;
    const configured = status.settings
      ? available.find(
          (address) =>
            address.interfaceName === status.settings!.interfaceName &&
            address.address === status.settings!.address
        )
      : undefined;
    setInterfaceAddress((configured ?? available[0]!).address);
  }, [available, interfaceAddress, status.settings]);
  const selected = available.find((address) => address.address === interfaceAddress);
  const [result, setResult] = useState<DeviceDiscoveryResult>();
  const [scanning, setScanning] = useState(false);
  const [identifying, setIdentifying] = useState(false);
  const [identified, setIdentified] = useState<PeerNearbyIdentification[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    setResult(undefined);
    setIdentified([]);
  }, [interfaceAddress]);
  const scan = async () => {
    if (!selected || scanning || busy) return;
    setScanning(true);
    setError('');
    setNotice('');
    try {
      const fresh = await discoveryRequest<DeviceDiscoveryResult>('scan', {
        interfaceName: selected.interfaceName,
        address: selected.address
      });
      setResult(fresh);
      const candidates = fresh.candidates.filter(
        (candidate) => candidate.supportedDiscoveryVersion
      );
      if (candidates.length) {
        setIdentifying(true);
        try {
          const verification = await apiRequest<{ identified: PeerNearbyIdentification[] }>(
            '/api/v1/connectors/devices/lan/nearby-verify',
            {
              method: 'POST',
              body: {
                candidates: candidates
                  .slice(0, 8)
                  .map((candidate) => ({ address: candidate.address, port: candidate.port }))
              }
            }
          );
          setIdentified(verification.identified);
        } catch {
          /* Identification is advisory; unknown rows simply show no pairing claim. */
        } finally {
          setIdentifying(false);
        }
      } else setIdentified([]);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : interfaceCopy('附近设备发现不可用，请检查网络')
      );
    } finally {
      setScanning(false);
    }
  };
  const pairs = status.pairs ?? [];
  const rowFor = (candidate: DeviceDiscoveryCandidate) => {
    const claim = identified.find(
      (item) =>
        item.candidate.address === candidate.address && item.candidate.port === candidate.port
    );
    const pair = claim ? pairs.find((entry) => entry.id === claim.pairingId) : undefined;
    return { claim, pair, changed: Boolean(claim && pair && pair.endpoint !== claim.endpoint) };
  };
  const updateAddress = async (claim: PeerNearbyIdentification) => {
    setIdentifying(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/v1/connectors/devices/lan/sync', {
        method: 'POST',
        body: { pairingId: claim.pairingId }
      });
      setNotice(interfaceCopy('已配对设备的地址已更新'));
      onPairUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : interfaceCopy('连接未完成，请重试'));
    } finally {
      setIdentifying(false);
    }
  };
  if (interfaces.isError)
    return (
      <Alert
        type="warning"
        title={interfaceCopy('附近设备发现不可用，请检查网络')}
        action={
          <Button
            type="text"
            loading={interfaces.isFetching}
            onClick={() => void interfaces.refetch()}
          >
            {interfaceCopy('重试')}
          </Button>
        }
      />
    );
  if (!available.length)
    return <p role="status">{interfaceCopy('附近设备发现不可用，请检查网络')}</p>;
  const candidates = result?.candidates ?? [];
  return (
    <div className="peer-nearby-devices">
      <label>
        {interfaceCopy('发现接口')}
        <Select
          aria-label={interfaceCopy('发现接口')}
          value={interfaceAddress}
          disabled={busy || scanning}
          onChange={setInterfaceAddress}
          options={available.map((address) => ({
            value: address.address,
            label: `${address.interfaceName} · ${address.address}`
          }))}
        />
      </label>
      <Button
        type="primary"
        loading={scanning}
        disabled={busy || !selected}
        onClick={() => void scan()}
      >
        {interfaceCopy(result ? '重新扫描' : '扫描附近设备')}
      </Button>
      {error && <Alert type="error" title={error} />}
      {notice && <p role="status">{notice}</p>}
      {scanning && <p role="status">{interfaceCopy('正在扫描附近设备…')}</p>}
      {result && !scanning && !candidates.length && (
        <p role="status">{interfaceCopy('未发现附近的 KeeCo 设备')}</p>
      )}
      {candidates.length > 0 && (
        <ul className="plugin-action-list">
          {candidates.map((candidate) => {
            const { claim, changed } = rowFor(candidate);
            return (
              <li key={`${candidate.address}:${candidate.port}:${candidate.serviceName}`}>
                <strong>{interfaceCopy('网络名称')}</strong>
                <div>
                  <p>
                    {candidate.serviceName} · {candidate.address}:{candidate.port}
                  </p>
                  {!candidate.supportedDiscoveryVersion && (
                    <p className="plugin-action-requirement">{interfaceCopy('版本不兼容')}</p>
                  )}
                  {claim ? (
                    <p>
                      <ProductStatus domain="device" value="paired" /> {claim.label}
                      {changed && (
                        <>
                          {' · '}
                          <Button
                            type="text"
                            disabled={busy || identifying}
                            onClick={() => void updateAddress(claim)}
                          >
                            {interfaceCopy('地址已变化，可更新')}
                          </Button>
                        </>
                      )}
                    </p>
                  ) : (
                    identifying && <p role="status">{interfaceCopy('正在核对已配对设备…')}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="plugin-action-requirement">
        {interfaceCopy('此列表仅显示同一网络中的设备，设备身份以连接码确认为准')}
      </p>
      <div className="local-peer-actions">
        <Button type="text" disabled={busy} onClick={onInvite}>
          {interfaceCopy('让对方扫描此码')}
        </Button>
        <Button type="text" disabled={busy} onClick={onJoin}>
          {interfaceCopy('我有对方的连接码')}
        </Button>
      </div>
    </div>
  );
}
