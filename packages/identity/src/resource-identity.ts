import type { Pool, PoolClient } from 'pg';
import {
  readResourceAuthenticatedAccount,
  type ResourceAuthentication
} from './resource-authentication.js';

export interface ResourceIdentitySource {
  account?: ResourceAuthentication;
  user?: { id: string; tenantId: string };
}
export interface ResourceIdentityMember {
  id: string;
  tenant_id: string;
  kind: string;
  name: string;
}
export interface ResourceIdentity {
  accountId: string | null;
  personal: boolean;
  members: ResourceIdentityMember[];
}

/** Verified account proof expands available grants, never the authority of a
 * resource. Enterprise authentication and membership are live resource facts. */
export async function readResourceIdentity(
  db: Pool | PoolClient,
  source: ResourceIdentitySource,
  lock = false
): Promise<ResourceIdentity | null> {
  let accountId: string;
  let personal: boolean;
  let expand: boolean;
  if (source.account) {
    const account = await readResourceAuthenticatedAccount(db, source.account, lock);
    if (!account) return null;
    accountId = account.account_id;
    personal = expand = true;
  } else if (source.user) {
    const row = (
      await db.query<{
        account_id: string;
        owner_user_id: string | null;
        authentication_mode: string;
      }>(
        `SELECT a.id AS account_id,a.owner_user_id,a.authentication_mode FROM identity_accounts a
       JOIN identity_account_memberships m ON m.account_id=a.id AND m.status='linked'
       JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
       LEFT JOIN identity_tenants t ON t.id=u.tenant_id
       WHERE u.id=$1 AND u.tenant_id=$2 AND a.status='active'
       AND (u.tenant_id='' OR (t.status='active' AND NOT t.sso_required))
       ${lock ? 'FOR SHARE OF a' : ''}`,
        [source.user.id, source.user.tenantId]
      )
    ).rows[0];
    if (!row) return null;
    accountId = row.account_id;
    personal = row.owner_user_id === source.user.id;
    // A sealed own-account subject may use grants from its account. An
    // enterprise credential must never become proof of an independent account.
    expand = personal && row.authentication_mode === 'account';
  } else return null;
  if (lock)
    await db.query(
      `SELECT t.id FROM identity_tenants t WHERE t.id IN (
       SELECT m.tenant_id FROM identity_account_memberships m
       WHERE m.account_id=$1 AND m.status='linked' AND ($2::boolean OR m.user_id=$3)
     ) ORDER BY t.id FOR SHARE OF t`,
      [accountId, expand, source.user?.id ?? null]
    );
  const members = (
    await db.query<ResourceIdentityMember>(
      `SELECT u.id,u.tenant_id,COALESCE(t.kind,'platform') AS kind,
      COALESCE(t.name,'平台') AS name FROM identity_account_memberships m
     JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
     LEFT JOIN identity_tenants t ON t.id=m.tenant_id
     WHERE m.account_id=$1 AND m.status='linked' AND ($2::boolean OR u.id=$3)
       AND (u.tenant_id='' OR (t.status='active' AND NOT t.sso_required))
     ORDER BY u.id ${lock ? 'FOR SHARE OF m,u' : ''}`,
      [accountId, expand, source.user?.id ?? null]
    )
  ).rows;
  if (
    source.account &&
    source.user &&
    !members.some(
      (member) => member.id === source.user!.id && member.tenant_id === source.user!.tenantId
    )
  )
    return null;
  return { accountId, personal, members };
}

export interface AccountEnterpriseContext {
  readonly tenantId: string;
  readonly kind: string;
  readonly name: string;
}

/**
 * Live enterprise (organization/team) contexts of an account — the WP12
 * step 1 overlay resolution set. Same membership truth readResourceIdentity
 * applies: linked membership, active user, active non-SSO tenant (an
 * account-session proof cannot satisfy enterprise SSO). Leaving a tenant or
 * losing the membership drops its context from the NEXT read — callers never
 * cache this, which is what makes enterprise resources "即时按策略失效"
 * (A23) while the account and its personal resources stay untouched.
 */
export async function enterpriseContextsOfAccount(
  db: Pool | PoolClient,
  accountId: string
): Promise<AccountEnterpriseContext[]> {
  const rows = await db.query<{ tenant_id: string; kind: string; name: string }>(
    `SELECT m.tenant_id, t.kind, t.name FROM identity_account_memberships m
     JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
     JOIN identity_tenants t ON t.id=m.tenant_id AND t.status='active' AND NOT t.sso_required
       AND t.kind IN ('organization','team')
     WHERE m.account_id=$1 AND m.status='linked'
     ORDER BY m.tenant_id`,
    [accountId]
  );
  return rows.rows.map((row) => ({ tenantId: row.tenant_id, kind: row.kind, name: row.name }));
}
