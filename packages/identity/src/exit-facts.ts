import type { SqliteOwnerDatabase } from './account-store-sqlite.js';
import type { PgIdentityQueryExecutor } from './sync-governance.js';
import { applyIdentitySqliteMigrations } from './sqlite-schema.js';

/**
 * Identity-owned exit policy facts (EC-05c/EC-08, 退出企业/云不损个人数据).
 *
 * A03's `CloudExitService` builds an exit plan from a facts port whose header
 * assigns the account/enterprise-policy facts to A02. Identity owns no sync
 * resource kinds (session/artifact/document/model-config/memory are A03's);
 * what identity owns is the POLICY CLASSIFICATION for a tenant: which
 * governance an exit plan must apply and whether the account behind the
 * tenant still stands. The assembled facts port (A01's composition) consults
 * this provider before classifying any resource — governance is never
 * widened by callers, only derived here.
 *
 * Classification rules (fail-closed):
 * - Personal tenants (kind='personal') → governance 'none': the account owner
 *   may export and exit; personal data must survive enterprise/cloud exit
 *   untouched (I02/I08).
 * - Organization tenants → governance 'restricted': enterprise policy keeps
 *   resources at their authority; an exiting member exports nothing owned by
 *   the organization (I08/I16).
 * - Unknown tenant → null: the exit plan blocks rather than guessing.
 */
export type ExitGovernance = 'none' | 'restricted';

export interface TenantExitPolicy {
  tenantId: string;
  tenantKind: 'personal' | 'organization';
  /** Derived strictly from tenant kind; callers cannot pass this in. */
  governance: ExitGovernance;
  tenantStatus: string;
  /** Accounts linked into this tenant (membership rows). */
  accountIds: readonly string[];
  /** True when every linked account row is active. */
  accountsActive: boolean;
}

export interface IdentityExitFactsPort {
  /**
   * Policy facts for one tenant. `null` for an unknown tenant — the exit
   * planner treats unreadable facts as a blocker, never as "no governance".
   */
  tenantExitPolicy(tenantId: string): Promise<TenantExitPolicy | null>;
}

export class SqliteIdentityExitFacts implements IdentityExitFactsPort {
  private constructor(private readonly db: SqliteOwnerDatabase) {}

  /** Applies the identity domain migrations (v1–v3), then returns the store. */
  static async open(db: SqliteOwnerDatabase): Promise<SqliteIdentityExitFacts> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteIdentityExitFacts(db);
  }

  async tenantExitPolicy(tenantId: string): Promise<TenantExitPolicy | null> {
    const tenant = (
      await this.db.query('SELECT kind,status FROM identity_tenants WHERE id=?', [tenantId])
    ).rows[0];
    if (!tenant) return null;
    const tenantKind = String(tenant['kind']) === 'personal' ? 'personal' : 'organization';
    const accounts = (
      await this.db.query(
        `SELECT DISTINCT a.id AS account_id,a.status AS status
         FROM identity_account_memberships m
         JOIN identity_accounts a ON a.id=m.account_id
         WHERE m.tenant_id=? AND m.status='linked'`,
        [tenantId]
      )
    ).rows;
    return {
      tenantId,
      tenantKind,
      governance: tenantKind === 'personal' ? 'none' : 'restricted',
      tenantStatus: String(tenant['status']),
      accountIds: accounts.map((row) => String(row['account_id'])),
      accountsActive: accounts.every((row) => String(row['status']) === 'active')
    };
  }
}

/**
 * Cloud twin of {@link SqliteIdentityExitFacts} on the PG identity authority
 * (A01's cloud CloudExitFacts composition named the missing A02 half: the
 * cloud plan needs the exit policy from the PG tables). Same decision table
 * as the SQLite twin — unknown tenant → null (the plan blocks, never
 * guesses); governance derived strictly from kind with every non-personal
 * kind (organization, team) fail-closed to 'restricted'; linked memberships
 * only; accountsActive true only while every linked account row is active.
 * Read-only, $n dialect, zero new migrations; the injectable executor keeps
 * it composable against the storage pool or a transaction client exactly
 * like PgHandoffGovernance.
 */
export class PgIdentityExitFacts implements IdentityExitFactsPort {
  constructor(private readonly exec: PgIdentityQueryExecutor) {}

  async tenantExitPolicy(tenantId: string): Promise<TenantExitPolicy | null> {
    const tenant = (
      await this.exec.query('SELECT kind, status FROM identity_tenants WHERE id=$1', [tenantId])
    ).rows[0];
    if (!tenant) return null;
    const tenantKind = String(tenant['kind']) === 'personal' ? 'personal' : 'organization';
    const accounts = (
      await this.exec.query(
        `SELECT DISTINCT a.id AS account_id, a.status AS status
         FROM identity_account_memberships m
         JOIN identity_accounts a ON a.id = m.account_id
         WHERE m.tenant_id=$1 AND m.status='linked'`,
        [tenantId]
      )
    ).rows;
    return {
      tenantId,
      tenantKind,
      governance: tenantKind === 'personal' ? 'none' : 'restricted',
      tenantStatus: String(tenant['status']),
      accountIds: accounts.map((row) => String(row['account_id'])),
      accountsActive: accounts.every((row) => String(row['status']) === 'active')
    };
  }
}
