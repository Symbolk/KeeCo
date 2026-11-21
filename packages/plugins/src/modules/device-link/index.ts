/** Both hosts expose a native implementation of the same standard plugin.
 * The personal host manages LAN peers; Web issues and revokes account-bound device grants. */
export { createDeviceConnectorPlugin as createWebDeviceLinkPlugin } from '../connections/devices/index.js';
export { createPeerConnectionsPlugin as createLocalDeviceLinkPlugin } from '@keeco/connections';
