import { pluginOwnerSchema, type PluginOwner } from '@keeco/contracts';
import type { Pool } from 'pg';

/** Personal plugin management follows the account owner, including spaces with guests. */
export async function pgOwnsPersonalPluginPartition(
  pool: Pool,
  actor: { tenantId: string; userId: string }
): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM identity_accounts a
     JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
     JOIN identity_account_memberships m ON m.account_id=a.id AND m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked'
     JOIN identity_tenants t ON t.id=u.tenant_id AND t.kind='personal' AND t.status='active' AND NOT t.sso_required
     WHERE a.status='active' AND u.id=$2 AND u.tenant_id=$1`,
    [actor.tenantId, actor.userId]
  );
  return result.rowCount === 1;
}

/** Resolve the durable resource owner from the configured identity store, never package input. */
export async function pgPluginOwner(pool: Pool, tenantId: string): Promise<PluginOwner> {
  const tenant = (
    await pool.query<{ kind: string }>(
      "SELECT kind FROM identity_tenants WHERE id=$1 AND status='active'",
      [tenantId]
    )
  ).rows[0];
  if (!tenant) throw new Error('Plugin owner is unavailable');
  if (tenant.kind === 'personal') {
    const rows = (
      await pool.query<{ account_id: string }>(
        `SELECT DISTINCT m.account_id FROM identity_account_memberships m
       JOIN identity_accounts a ON a.id=m.account_id AND a.status='active' AND a.owner_user_id=m.user_id
       JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
       WHERE m.tenant_id=$1 AND m.status='linked'`,
        [tenantId]
      )
    ).rows;
    if (rows.length !== 1) throw new Error('Personal plugin owner is ambiguous or unavailable');
    return pluginOwnerSchema.parse({ kind: 'account', id: rows[0]!.account_id });
  }
  return pluginOwnerSchema.parse({
    kind: tenant.kind === 'organization' ? 'enterprise' : tenant.kind,
    id: tenantId
  });
}
