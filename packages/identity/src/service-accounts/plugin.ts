import { Service, type Context, type Plugin } from '@keeco/cordis';
import { ServiceAccountService, type ServiceAccountDeps } from './service.js';

declare module '@keeco/cordis' {
  interface Context {
    serviceAccounts: ServiceAccountServiceHost;
  }
}

/**
 * Official-Cordis host for the service-account governance service, twin of
 * IdentityAuthorizationServiceHost: the plugin owns nothing but lifecycle —
 * construct once, expose as `ctx.serviceAccounts`, close on dispose, and
 * WAIT for admitted calls so the pool's owner can close it safely after
 * disposal settles. All dependencies (store, permission authority,
 * transactor, audit) are injected by the composition root.
 */
export class ServiceAccountServiceHost extends Service {
  readonly accounts: ServiceAccountService;

  constructor(ctx: Context, deps: ServiceAccountDeps) {
    super(ctx, 'serviceAccounts');
    this.accounts = new ServiceAccountService(deps);
  }

  /** Real shutdown: stop admitting work, then wait for admitted calls. */
  release(): Promise<void> {
    this.accounts.close();
    return this.accounts.drain();
  }

  get closed(): boolean {
    return this.accounts.closed;
  }
}

export function createServiceAccountPlugin(deps: ServiceAccountDeps): Plugin.Object {
  return {
    name: 'keeco-identity-service-accounts',
    apply(ctx) {
      const host = new ServiceAccountServiceHost(ctx, deps);
      ctx.effect(() => {
        // Return the promise-returning teardown: Cordis chains it into
        // dispose, so disposal resolves only after in-flight calls settle.
        return () => host.release();
      }, 'keeco-identity-service-accounts-service');
    }
  };
}
