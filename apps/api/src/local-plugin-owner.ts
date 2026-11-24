import { AsyncLocalStorage } from 'node:async_hooks';
import { pluginOwnerSchema, type PluginOwner } from '@keeco/contracts';
import type { SqliteDatabase } from '@keeco/storage';

const ownerScopes = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

/** Reuse one owner lookup for every binding resolved by a single submission. */
export function withPluginOwnerScope<T>(action: () => T): T {
  return ownerScopes.run(new Map(), action);
}

/** Share an in-flight owner read inside the active submission scope. */
export function memoizePluginOwner<T>(key: string, load: () => Promise<T>): Promise<T> {
  const scope = ownerScopes.getStore();
  if (!scope) return load();
  const cached = scope.get(key) as Promise<T> | undefined;
  if (cached) return cached;
  const pending = load().catch((error: unknown) => {
    scope.delete(key);
    throw error;
  });
  scope.set(key, pending);
  return pending;
}

/** The authenticated host owner is the data owner; the resource tenant is only an authorization coordinate. */
export function localPluginOwner(db: SqliteDatabase, tenantId: string): Promise<PluginOwner> {
  return memoizePluginOwner(`tenant:${tenantId}`, async () => {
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
  });
}
