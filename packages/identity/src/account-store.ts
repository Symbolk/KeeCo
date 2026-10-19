import type { AccountLogin, AccountPrincipal } from './account-identity.js';

/**
 * Neutral account use-case transaction port (interfaces.md §4: "抽出账号
 * 创建/绑定/认领用例的事务端口，再提供 PG/SQLite").
 *
 * The PG adapter (`account-store-pg.ts`) is the SQL moved verbatim out of
 * AccountIdentityService, so managed deployments keep their exact behavior.
 * The SQLite adapter (`account-store-sqlite.ts`) implements the same use
 * cases as ONE atomic batch on the single local owner database — the same
 * contract, asserted by the same behavioral tests (S24), not mirrored prose.
 *
 * The port deliberately covers only what a local entry needs to authenticate
 * its default actor (localDefault / resolve / logout); password, Feishu and
 * account-lifecycle use cases remain PG-only until a local authority for them
 * is actually designed.
 */

export interface AccountUseCaseMetadata {
  ip: string | null;
  userAgent: string | null;
  deviceKey?: string | undefined;
}

export interface AccountIdentityStorePort {
  /**
   * The trusted local-mode bootstrap/login (T04): creates the default account
   * — personal tenant, owner user, tenant_admin binding, unusable credential,
   * audit trail and a live session — as one atomic unit on first call, then
   * mints sessions for the SAME account forever after. A second default can
   * never come into existence.
   */
  localDefault(
    metadata: AccountUseCaseMetadata
  ): Promise<{ login: AccountLogin; tenantId: string }>;
  /** Account-session principal for a live `acs_` token, else null. */
  resolve(token: string): Promise<AccountPrincipal | null>;
  /** Revoke the session a token points at (撤销). Idempotent. */
  logout(token: string): Promise<void>;
}
