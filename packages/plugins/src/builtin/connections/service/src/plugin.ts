import { Service, type Context, type Plugin } from '@keeco/cordis';
import type { CredentialStore } from '@keeco/credentials';
import {
  ConnectionsService,
  type ConnectorAdapter,
  type ManagedConnectorProvider,
  type ConnectionsOptions
} from './connectors.js';
import { createHttpRequestConnector, type HttpRequestConnectorOptions } from './http-request.js';

declare module '@keeco/cordis' {
  interface Context {
    connections: ConnectionsHost;
  }
}

/** Cordis owns the registry. Providers own their registration, accounts outlive provider unload. */
export class ConnectionsHost extends Service {
  readonly service: ConnectionsService;

  constructor(ctx: Context, options: ConnectionsOptions) {
    super(ctx, 'connections');
    this.service = new ConnectionsService(options);
    ctx.effect(() => () => this.service.close());
  }

  register(adapter: ConnectorAdapter | ManagedConnectorProvider): () => void {
    return this.ctx.effect(() => this.service.registerAdapter(adapter));
  }

  managementPort<Port extends object>(connectorId: string): Port {
    return this.service.managementPort<Port>(connectorId);
  }

  catalog(...args: Parameters<ConnectionsService['catalog']>) {
    return this.service.catalog(...args);
  }
  connect(...args: Parameters<ConnectionsService['connect']>) {
    return this.service.connect(...args);
  }
  list(...args: Parameters<ConnectionsService['list']>) {
    return this.service.list(...args);
  }
  listServices(...args: Parameters<ConnectionsService['listServices']>) {
    return this.service.listServices(...args);
  }
  select(...args: Parameters<ConnectionsService['select']>) {
    return this.service.select(...args);
  }
  authorizeUse(...args: Parameters<ConnectionsService['authorizeUse']>) {
    return this.service.authorizeUse(...args);
  }
  invoke(...args: Parameters<ConnectionsService['invoke']>) {
    return this.service.invoke(...args);
  }
  refresh(...args: Parameters<ConnectionsService['refresh']>) {
    return this.service.refresh(...args);
  }
  updateCredential(...args: Parameters<ConnectionsService['updateCredential']>) {
    return this.service.updateCredential(...args);
  }
  grantOperations(...args: Parameters<ConnectionsService['grantOperations']>) {
    return this.service.grantOperations(...args);
  }
  disconnect(...args: Parameters<ConnectionsService['disconnect']>) {
    return this.service.disconnect(...args);
  }
}

export function createConnectionsPlugin(options: {
  /** Override only for an explicit host storage policy. Defaults to the shared ctx.credentials. */
  store?: CredentialStore | null;
  resolveAccountId: ConnectionsOptions['resolveAccountId'];
}): Plugin.Object {
  return {
    name: 'keeco-connections',
    inject: options.store === undefined ? ['credentials'] : [],
    apply(ctx) {
      new ConnectionsHost(ctx, {
        ...(options.store === null ? {} : { store: options.store ?? ctx.credentials }),
        resolveAccountId: options.resolveAccountId
      });
    }
  };
}

/** Use from service plugins. Unloading this fiber immediately retracts its provider. */
export function createConnectorPlugin(
  adapter: ConnectorAdapter | ManagedConnectorProvider
): Plugin.Object {
  return {
    name: `keeco-connector-${adapter.id}`,
    inject: ['connections'],
    apply(ctx) {
      ctx.connections.register(adapter);
    }
  };
}

export function createHttpRequestConnectorPlugin(
  options: HttpRequestConnectorOptions = {}
): Plugin.Object {
  return createConnectorPlugin(createHttpRequestConnector(options));
}
