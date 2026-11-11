import type { AdminUserDirectoryStore } from './storage/admin-directory-store.js';

export async function listAdminUsers(
  store: AdminUserDirectoryStore,
  tenantId: string,
  query: Record<string, unknown>,
  canReadLogins: boolean
) {
  const rawLimit = query.limit === undefined ? null : Number(query.limit);
  const limit =
    rawLimit === null
      ? null
      : Number.isSafeInteger(rawLimit)
        ? Math.min(200, Math.max(1, rawLimit))
        : 20;
  const rawOffset = Number(query.offset ?? 0);
  const offset = limit && Number.isSafeInteger(rawOffset) ? Math.max(0, rawOffset) : 0;
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const status = typeof query.status === 'string' ? query.status : '';
  const row = await store.users(tenantId, { status, search, limit, offset, canReadLogins });
  return {
    data: (row.data as Record<string, unknown>[]).map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      email: r.email,
      displayName: r.display_name,
      status: r.status,
      roles: r.roles,
      teamId: r.team_id,
      teamName: r.team_name ?? '',
      teamPath: r.team_path ?? '',
      passwordResetRequired: r.password_change_required,
      ...(canReadLogins ? { lastLoginAt: r.last_login_at } : {}),
      joinedAt: r.joined_at,
      createdAt: new Date(String(r.created_at)).toISOString(),
      updatedAt: new Date(String(r.updated_at)).toISOString()
    })),
    ...(limit === null
      ? {}
      : {
          pagination: { current: Math.floor(offset / limit) + 1, pageSize: limit, total: row.total }
        })
  };
}
