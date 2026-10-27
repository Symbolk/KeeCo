import { expect, it } from 'vitest';
import { selectPeerNetwork, nodePeerPlatform } from '@keeco/connections';
import type { HostNetworkAddress } from '@keeco/contracts';
const address = (
  interfaceName: string,
  address: string,
  cidr = '192.168.1.0/24'
): HostNetworkAddress => ({
  interfaceName,
  address,
  cidr,
  family: 'IPv4',
  internal: false,
  discoveryAvailable: true
});
const wifi = address('en0', '192.168.1.20');
const ethernet = address('en1', '10.0.0.20', '10.0.0.0/24');
const options = { contains: nodePeerPlatform.containsAddress };
it('chooses Wi-Fi rather than VPN, virtual or mobile-data adapters without a UI choice', () => {
  const vpn = address('utun0', '10.1.1.2', '10.0.0.0/8');
  expect(
    selectPeerNetwork(
      [
        vpn,
        address('docker0', '172.17.0.1', '172.17.0.0/16'),
        address('pdp_ip0', '10.4.0.2', '10.0.0.0/8'),
        ethernet,
        wifi
      ],
      { ...options, saved: vpn }
    )
  ).toBe(wifi);
});
it('matches the QR target subnet, preferring the most specific local network', () => {
  const broad = address('en2', '10.3.1.2', '10.0.0.0/8');
  expect(
    selectPeerNetwork([wifi, broad, ethernet], { ...options, saved: wifi, target: '10.0.0.42' })
  ).toBe(ethernet);
  expect(selectPeerNetwork([wifi, ethernet], { ...options, target: '8.8.8.8' })).toBeUndefined();
});
it('uses a valid saved adapter and recovers when its address changes', () => {
  expect(selectPeerNetwork([ethernet, wifi], { ...options, saved: ethernet })).toBe(ethernet);
  const changed = { ...wifi, address: '192.168.1.25' };
  expect(selectPeerNetwork([changed], { ...options, saved: wifi })).toBe(changed);
});
it('does not select loopback, IPv6 or missing networks and prefers a routed address to link-local', () => {
  expect(
    selectPeerNetwork(
      [
        { ...wifi, internal: true },
        { ...wifi, family: 'IPv6' }
      ],
      options
    )
  ).toBeUndefined();
  expect(
    selectPeerNetwork([address('en0', '169.254.1.2', '169.254.0.0/16'), ethernet], options)
  ).toBe(ethernet);
  expect(selectPeerNetwork([], options)).toBeUndefined();
});
