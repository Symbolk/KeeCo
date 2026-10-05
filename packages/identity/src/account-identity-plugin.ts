import { Service, type Context, type Plugin } from '@keeco/cordis';
import type { Pool } from 'pg';
import { AccountIdentityService, type AccountIdentityOptions } from './account-identity.js';

declare module '@keeco/cordis' {
  interface Context {
    accountIdentity: AccountIdentityHost;
  }
}
export class AccountIdentityHost extends Service {
  readonly accounts: AccountIdentityService;
  constructor(ctx: Context, pool: Pool, options: AccountIdentityOptions) {
    super(ctx, 'accountIdentity');
    this.accounts = new AccountIdentityService(pool, options);
  }
  async release(): Promise<void> {
    this.accounts.close();
    await this.accounts.drain();
  }
}
export function createAccountIdentityPlugin(
  pool: Pool,
  options: AccountIdentityOptions
): Plugin.Object {
  return {
    name: 'keeco-account-identity',
    apply(ctx) {
      const host = new AccountIdentityHost(ctx, pool, options);
      ctx.effect(() => () => host.release(), 'keeco-account-identity');
    }
  };
}
