import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import { Service, type Plugin, type Context } from '@keeco/cordis';
import type { HostNetworkAddress } from '@keeco/contracts';

export interface HostNetworkPort {
  addresses(): HostNetworkAddress[];
}

export function createNodeHostNetwork(): HostNetworkPort {
  return {
    addresses: () =>
      Object.entries(networkInterfaces()).flatMap(([interfaceName, addresses]) =>
        (addresses ?? []).map((item) => ({
          interfaceName,
          address: item.address,
          family: item.family,
          cidr: item.cidr,
          internal: item.internal,
          discoveryAvailable:
            !item.internal && item.family === 'IPv4' && isIP(item.address) === 4 && !!item.cidr
        }))
      )
  };
}

declare module '@keeco/cordis' {
  interface Context {
    hostNetwork: HostNetworkHost;
  }
}

export class HostNetworkHost extends Service implements HostNetworkPort {
  constructor(
    ctx: Context,
    private readonly port: HostNetworkPort
  ) {
    super(ctx, 'hostNetwork');
  }

  addresses() {
    return this.port.addresses();
  }
}

export function createHostNetworkPlugin(
  port: HostNetworkPort = createNodeHostNetwork()
): Plugin.Object {
  return {
    name: 'keeco-host-network',
    apply(ctx) {
      new HostNetworkHost(ctx, port);
    }
  };
}
