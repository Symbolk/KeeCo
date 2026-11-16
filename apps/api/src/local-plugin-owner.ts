import { pluginOwnerSchema, type PluginOwner } from '@keeco/contracts';
import type { SqliteDatabase } from '@keeco/storage';

/** The authenticated host owner is the data owner; the resource tenant is only an authorization coordinate. */
export async function localPluginOwner(db: SqliteDatabase, tenantId: string): Promise<PluginOwner> {
  const row = (
    await db.query(
      `SELECT h.owner_id FROM host_owners h
    JOIN identity_users u ON u.id=h.owner_user_id AND u.status='active'
    JOIN identity_tenants t ON t.id=h.tenant_id AND t.status='active'
    WHERE h.tenant_id=?`,
      [tenantId]
    )
  ).rows[0];
  if (!row) throw new Error('Plugin owner is unavailable');
  return pluginOwnerSchema.parse({ kind: 'local-owner', id: row.owner_id });
}
