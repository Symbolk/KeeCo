import type { Pool, PoolClient } from 'pg';
import { readAuthenticatedAccount, type AccountAuthentication } from './account-authentication.js';

export interface ResourceIdentitySource {
  account?: AccountAuthentication;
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
    const account = await readAuthenticatedAccount(db, source.account, lock);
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
