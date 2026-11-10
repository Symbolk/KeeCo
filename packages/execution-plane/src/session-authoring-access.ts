import type { Pool } from 'pg';

/** Session authoring belongs to an active user, regardless of workspace kind.
 * This is not a grant to another user's resources; callers still check their owners.
 */
export async function canUseSessionAuthoring(
  pool: Pool,
  actor: { tenantId: string; userId: string }
): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM identity_users u
     JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active'
     JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=t.id AND m.status='linked'
     JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
     WHERE u.id=$2 AND u.tenant_id=$1 AND u.status='active'`,
    [actor.tenantId, actor.userId]
  );
  return result.rowCount === 1;
}
