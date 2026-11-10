import { Service, type Context, type Plugin } from '@keeco/cordis';
import type { Pool } from 'pg';
import { AccountIdentityService, type AccountIdentityOptions } from './account-identity.js';
import type { AccountIdentityStorePort } from './account-store.js';

declare module '@keeco/cordis' {
  interface Context {
    accountIdentity: AccountIdentityHost;
  }
}
export class AccountIdentityHost extends Service {
  readonly accounts: AccountIdentityService;
  constructor(
    ctx: Context,
    pool: Pool | undefined,
    options: AccountIdentityOptions,
    store?: AccountIdentityStorePort
  ) {
    super(ctx, 'accountIdentity');
    this.accounts = new AccountIdentityService(pool, options, store);
  }
  async release(): Promise<void> {
    this.accounts.close();
    await this.accounts.drain();
  }
}
/** Managed (PostgreSQL) composition — unchanged wiring. */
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
/**
 * Local (personal) composition: the account port is served by the local
 * SQLite authority instead of PostgreSQL. PG-only account operations answer
 * `account_backend_unavailable` (503) on this host.
 */
export function createLocalAccountIdentityPlugin(
  store: AccountIdentityStorePort,
  options: AccountIdentityOptions
): Plugin.Object {
  return {
    name: 'keeco-account-identity-local',
    apply(ctx) {
      const host = new AccountIdentityHost(ctx, undefined, options, store);
      ctx.effect(() => () => host.release(), 'keeco-account-identity-local');
    }
  };
}
