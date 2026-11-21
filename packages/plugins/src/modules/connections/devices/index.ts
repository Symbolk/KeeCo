import type { DeviceTrustPort } from '@keeco/identity';
import {
  ConnectionError,
  createConnectorPlugin,
  type ManagedConnectorProvider
} from '@keeco/connections';

export const DEVICE_CONNECTOR_ID = 'devices';

/** Device trust, pairing and transport retain their existing single data owner.
 * The connector owns their registration and public discovery/management lifecycle.
 * A device connection never creates a service token or implies an operation grant.
 */
export function createDeviceConnectorProvider(
  port: DeviceTrustPort,
  resolveAccountId: (token: string) => Promise<string | null>
): ManagedConnectorProvider<DeviceTrustPort> {
  return {
    id: DEVICE_CONNECTOR_ID,
    title: 'KeeCo 设备',
    kind: 'device',
    authentication: 'pairing',
    port,
    async list(caller) {
      if (!caller.token)
        throw new ConnectionError('connector_unauthorized', '请验证身份后查看设备连接。');
      if ((await resolveAccountId(caller.token)) !== caller.accountId)
        throw new ConnectionError('connector_unauthorized', '设备身份与当前账号不一致。');
      const devices = await port.listDevices({ token: caller.token });
      return devices.map((device) => ({
        kind: 'device' as const,
        connectorId: DEVICE_CONNECTOR_ID,
        connectionId: device.id,
        ownerAccountId: caller.accountId,
        visibility: 'personal' as const,
        accountLabel: device.peer.label,
        grantedOperations: [],
        status: device.status,
        connectedAt: device.establishedAt,
        expiresAt: device.expiresAt,
        device: {
          direction: 'inbound' as const,
          peer: device.peer,
          credentialGeneration: device.credentialGeneration,
          lastSeenAt: device.lastSeenAt
        }
      }));
    }
  };
}

export function createDeviceConnectorPlugin(
  port: DeviceTrustPort,
  resolveAccountId: (token: string) => Promise<string | null>
) {
  return createConnectorPlugin(createDeviceConnectorProvider(port, resolveAccountId));
}

export * from './supervisor.js';
