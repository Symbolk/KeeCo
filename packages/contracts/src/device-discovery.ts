import { z } from 'zod';

/** Discovery observations are never device identities or authorization proofs. */
export const DeviceDiscoveryScanSchema = z.strictObject({
  interfaceName: z.string().min(1).max(128),
  address: z.ipv4()
});
export type DeviceDiscoveryScan = z.infer<typeof DeviceDiscoveryScanSchema>;

export interface HostNetworkAddress {
  interfaceName: string;
  address: string;
  family: 'IPv4' | 'IPv6';
  cidr: string | null;
  internal: boolean;
  discoveryAvailable: boolean;
}

export interface DeviceDiscoveryCandidate {
  /** DNS service name: an untrusted external protocol identifier, not an entity ID. */
  serviceName: string;
  interfaceName: string;
  localAddress: string;
  address: string;
  port: number;
  discoveryVersion: string;
  supportedDiscoveryVersion: boolean;
  verified: false;
  expiresAt: string;
}

export interface DeviceDiscoveryResult {
  candidates: DeviceDiscoveryCandidate[];
  completedAt: string;
}
