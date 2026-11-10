import { Service, type Context, type Plugin } from '@keeco/cordis';
import {
  IdentityAuthorizationService,
  type IdentityAuthorizationDeps
} from './authorization-service.js';

declare module '@keeco/cordis' {
  interface Context {
    identityAuthorization: IdentityAuthorizationServiceHost;
  }
}

/**
 * Official-Cordis host for the identity permission/role-governance service.
 * The plugin owns nothing but lifecycle: the service is constructed once,
 * exposed as `ctx.identityAuthorization`, and CLOSED on dispose — after that
 * every judgment and governance call rejects. The user store, role directory,
 * transactor and audit writer are injected by the composition root and remain
 * its property (the borrowed pool belongs to its owner); dispose never closes
 * them. Disposal WAITS for calls the service already admitted: release()
 * closes the gate and then awaits drain(), so once the plugin's dispose
 * settles no authorization write is still in flight and the pool's owner may
 * close it safely (Cordis chains promise-returning effect teardowns).
 */
export class IdentityAuthorizationServiceHost extends Service {
  readonly authorization: IdentityAuthorizationService;

  constructor(ctx: Context, deps: IdentityAuthorizationDeps) {
    super(ctx, 'identityAuthorization');
    this.authorization = new IdentityAuthorizationService(deps);
  }

  /** Real shutdown: stop admitting work, then wait for admitted calls. */
  release(): Promise<void> {
    this.authorization.close();
    return this.authorization.drain();
  }

  get closed(): boolean {
    return this.authorization.closed;
  }
}

/**
 * Identity authorization plugin factory. All dependencies are injected by
 * the composition root — the plugin never invents a permission source or a
 * default-allow fallback.
 */
export function createIdentityAuthorizationPlugin(deps: IdentityAuthorizationDeps): Plugin.Object {
  return {
    name: 'keeco-identity-authorization',
    apply(ctx) {
      const host = new IdentityAuthorizationServiceHost(ctx, deps);
      ctx.effect(() => {
        // Return the promise: Cordis chains it into dispose, so disposal
        // resolves only after in-flight service calls have converged.
        return () => host.release();
      }, 'keeco-identity-authorization-service');
    }
  };
}
