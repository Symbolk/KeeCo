/** Shared peer state machine; native hosts supply transport and OS facilities. */
export * from './peer-connections-core.js';
export type { HostNetworkPort } from './host-network.js';
export type { DeviceDiscoveryDriver } from './device-discovery.js';

export * from './peer-sessions.js';
export * from './connected-peer-sessions.js';
