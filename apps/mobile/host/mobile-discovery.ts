import { PeerTrustError } from '@keeco/identity/portable';
import { DeviceDiscoveryService, type DeviceDiscoveryDriver } from '@keeco/connections/portable';
import type {
  HostNetworkAddress,
  DeviceDiscoveryCandidate,
  DeviceDiscoveryResult
} from '@keeco/contracts';
import type { TrustedPeerFacility } from '../src/trusted-peer.js';

/** Native mDNS browse behind the peer facility. Candidates stay identity-free;
 * only /v1/hello probes against paired certificates may claim a device. */
interface MobileDiscoveryEvents {
  platform: { containsAddress(cidr: string, address: string): boolean };
  onEvent(tap: (event: Record<string, unknown>) => void): () => void;
  facilityCall<T>(operation: Parameters<TrustedPeerFacility['call']>[0], payload?: unknown): T;
}

/** 3s bounded window mirroring the desktop mDNS driver. */
const scanMilliseconds = 3000;

export function mobileDiscoveryDriver(transport: MobileDiscoveryEvents): DeviceDiscoveryDriver {
  return {
    async scan(address: HostNetworkAddress, signal: AbortSignal) {
      if (signal.aborted) throw new PeerTrustError('peer_transport_cancelled', 499);
      let detach: (() => void) | undefined;
      let stopScan: (() => void) | undefined;
      let clearScan: (() => void) | undefined;
      const finish = () => {
        clearScan?.();
        detach?.();
        detach = undefined;
        stopScan?.();
        stopScan = undefined;
      };
      try {
        const start = transport.facilityCall<{ scanId: number }>('discovery-start', {
          interfaceName: address.interfaceName,
          address: address.address
        });
        const candidates = new Map<string, DeviceDiscoveryCandidate>();
        const completed = new Promise<DeviceDiscoveryResult>((resolve, reject) => {
          const timer = setTimeout(() => {
            resolve({
              candidates: [...candidates.values()],
              completedAt: new Date().toISOString()
            });
          }, scanMilliseconds);
          timer.unref?.();
          const abort = () => {
            clearTimeout(timer);
            reject(new PeerTrustError('peer_transport_cancelled', 499));
          };
          signal.addEventListener('abort', abort, { once: true });
          clearScan = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
          };
          if (signal.aborted) abort();
          detach = transport.onEvent((event) => {
            if (event['scanId'] !== start.scanId) return;
            if (event['kind'] === 'discovery-end') {
              if (typeof event['code'] === 'string' && event['code']) {
                reject(new PeerTrustError(event['code'], 503));
                return;
              }
              resolve({
                candidates: [...candidates.values()],
                completedAt: new Date().toISOString()
              });
              return;
            }
            const remote = event['address'];
            if (
              event['kind'] !== 'discovery' ||
              event['interfaceName'] !== address.interfaceName ||
              typeof remote !== 'string' ||
              !address.cidr ||
              !transport.platform.containsAddress(address.cidr, remote)
            )
              return;
            const serviceName = String(event['serviceName'] ?? '');
            const candidate: DeviceDiscoveryCandidate = {
              serviceName,
              interfaceName: address.interfaceName,
              localAddress: address.address,
              address: remote,
              port: Number(event['port'] ?? 0),
              discoveryVersion: String(event['version'] ?? ''),
              // Discovery reports the native TXT version without granting identity.
              supportedDiscoveryVersion: String(event['version'] ?? '') === '1',
              verified: false,
              expiresAt: new Date(Date.now() + 75000).toISOString()
            };
            if (
              candidate.serviceName &&
              candidate.address &&
              candidate.port > 0 &&
              candidate.port <= 65535
            )
              candidates.set(`${serviceName}:${candidate.address}:${candidate.port}`, candidate);
          });
          stopScan = () => {
            try {
              transport.facilityCall('discovery-stop', { scanId: start.scanId });
            } catch {
              /* Stopping an already finished scan is not an error here. */
            }
          };
        });
        return await completed;
      } finally {
        finish();
      }
    }
  };
}

/** The same portable service as desktop; no durable records by design. */
export function mobileDiscovery(transport: MobileDiscoveryEvents): DeviceDiscoveryService {
  return new DeviceDiscoveryService(
    { addresses: () => transport.facilityCall<HostNetworkAddress[]>('addresses') },
    mobileDiscoveryDriver(transport)
  );
}
