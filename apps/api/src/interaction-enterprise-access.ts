import type { FastifyRequest } from 'fastify';
import type { Pool } from 'pg';

interface AccountPrincipal {
  readonly accountId: string;
  readonly userId: string | null;
  readonly tenantId: string | null;
}

export const accountRequired = (request: FastifyRequest): AccountPrincipal | null => {
  const principal = request.sessionPrincipal;
  if (!principal?.accountId) return null;
  return {
    accountId: principal.accountId,
    userId: principal.user?.id ?? null,
    tenantId: principal.user?.tenantId ?? null
  };
};

/** Use the authenticated account and membership row for both the management
 * affordance and the write gate. A role from another enterprise cannot match. */
export async function isEnterpriseRegistryAdmin(
  pool: Pool,
  principal: AccountPrincipal
): Promise<boolean> {
  if (!principal.userId || !principal.tenantId) return false;
  const result = await pool.query(
    `SELECT 1 FROM identity_account_memberships m
     JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
     JOIN identity_tenants t ON t.id=m.tenant_id AND t.status='active' AND NOT t.sso_required
       AND t.kind IN ('organization','team')
     JOIN identity_user_roles ur ON ur.user_id=m.user_id
     JOIN identity_roles r ON r.id=ur.role_id AND r.code='tenant_admin' AND NOT r.deleted
     WHERE m.account_id=$1 AND m.user_id=$2 AND m.tenant_id=$3 AND m.status='linked' LIMIT 1`,
    [principal.accountId, principal.userId, principal.tenantId]
  );
  return result.rowCount === 1;
}

/** The caller's current tenant must be an active, non-SSO collective space —
 * personal/platform tenants have no enterprise endpoints to register. */
export async function collectiveTenantOf(
  pool: Pool,
  tenantId: string
): Promise<{ ok: true } | { ok: false; code: 'tenant_not_eligible' | 'permission_denied' }> {
  const result = await pool.query<{ kind: string; status: string; sso_required: boolean }>(
    `SELECT kind, status, sso_required FROM identity_tenants WHERE id=$1`,
    [tenantId]
  );
  const tenant = result.rows[0];
  if (!tenant || tenant.status !== 'active' || !['organization', 'team'].includes(tenant.kind))
    return { ok: false, code: 'tenant_not_eligible' };
  // An account-session proof cannot satisfy enterprise SSO — the same line
  // readResourceIdentity draws for grant expansion.
  if (tenant.sso_required) return { ok: false, code: 'permission_denied' };
  return { ok: true };
}
