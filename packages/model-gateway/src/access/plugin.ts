import { Service, type Context, type Plugin } from '@keeco/cordis';
import type { GatewayApiKeyStore } from './port.js';
import { GatewayKeyService, type GatewayKeyServiceOptions } from './service.js';
import { GovernedGatewayKeyService, type GovernedGatewayKeyServiceDeps } from './governed.js';

declare module '@keeco/cordis' {
  interface Context {
    gatewayKeys: GatewayKeyServiceHost;
    gatewayGovernedKeys: GovernedGatewayKeyServiceHost;
  }
}

/**
 * Official-Cordis host for the gateway key services (P01c round 2), twin of
 * the identity service-account plugin: the plugin owns nothing but
 * lifecycle. Both services are constructed once from injected dependencies
 * (stores, authorities, transactor, audit — the borrowed pool belongs to
 * the composition root and dispose NEVER closes it), exposed as
 * `ctx.gatewayKeys` / `ctx.gatewayGovernedKeys`, and closed on dispose.
 *
 * Disposal WAITS for admitted work: `release()` closes the admission gate
 * and then awaits `drain()`, so once the plugin's dispose settles no
 * authentication or key transaction is still in flight and the pool's
 * owner may close it safely (Cordis chains promise-returning effect
 * teardowns). An initialization failure throws BEFORE any effect is
 * registered, so the borrowed resources stay open for their owner.
 */
export class GatewayKeyServiceHost extends Service {
  readonly keys: GatewayKeyService;

  constructor(ctx: Context, store: GatewayApiKeyStore, options: GatewayKeyServiceOptions = {}) {
    super(ctx, 'gatewayKeys');
    this.keys = new GatewayKeyService(store, options);
  }

  /** Real shutdown: stop admitting work, then wait for admitted calls. */
  release(): Promise<void> {
    this.keys.close();
    return this.keys.drain();
  }

  get closed(): boolean {
    return this.keys.closed;
  }
}

export class GovernedGatewayKeyServiceHost extends Service {
  readonly governed: GovernedGatewayKeyService;

  constructor(ctx: Context, deps: GovernedGatewayKeyServiceDeps) {
    super(ctx, 'gatewayGovernedKeys');
    this.governed = new GovernedGatewayKeyService(deps);
  }

  /** Real shutdown: stop admitting work, then wait for admitted writes. */
  release(): Promise<void> {
    this.governed.close();
    return this.governed.drain();
  }

  get closed(): boolean {
    return this.governed.closed;
  }
}

export interface GatewayKeyPluginDeps {
  readonly keyStore: GatewayApiKeyStore;
  readonly keyOptions?: GatewayKeyServiceOptions;
  readonly governed: Omit<GovernedGatewayKeyServiceDeps, 'now'> & { readonly now?: () => Date };
}

export function createGatewayKeyPlugin(deps: GatewayKeyPluginDeps): Plugin.Object {
  return {
    name: 'keeco-gateway-keys',
    apply(ctx) {
      const keyHost = new GatewayKeyServiceHost(ctx, deps.keyStore, deps.keyOptions);
      const governedHost = new GovernedGatewayKeyServiceHost(ctx, deps.governed);
      ctx.effect(() => {
        // Promise-returning teardown: disposal resolves only after every
        // admitted verification / governed transaction has settled.
        return () => Promise.all([keyHost.release(), governedHost.release()]).then(() => {});
      }, 'keeco-gateway-keys-service');
    }
  };
}
