import type { Pool, PoolClient } from 'pg';
import {
  authenticationAudit,
  readAuthenticatedAccount,
  type AccountAuthentication,
  type IdentityAuthentication
} from './account-authentication.js';

export type WorkContextState = 'active' | 'invited' | 'suspended' | 'left';
export interface AccountWorkContext {
  /** Historical tenant user id, also the authorization and authorship subject. */
  id: string;
  tenantId: string;
  name: string;
  kind: 'personal' | 'organization' | 'team' | 'platform';
  state: WorkContextState;
  requiresEnterpriseAuthentication: boolean;
  teams?: { id: string; name: string }[];
}
export type ParticipationFailure =
  | 'context_unavailable'
  | 'context_pending'
  | 'enterprise_authentication_required'
  | 'account_authentication_required'
  | 'context_selection_required'
  | 'context_switching_removed'
  | 'personal_context_requires_deletion'
  | 'last_administrator';
export class ParticipationError extends Error {
  constructor(readonly code: ParticipationFailure) {
    super(code);
    this.name = 'ParticipationError';
  }
}
interface ContextRow {
  user_id: string;
  tenant_id: string;
  account_id: string;
  name: string;
  kind: 'personal' | 'organization' | 'team' | 'platform';
  membership_status: 'linked' | 'left';
  user_status: string;
  tenant_status: string;
  sso_required: boolean;
}
function context(row: ContextRow): AccountWorkContext {
  return {
    id: row.user_id,
    tenantId: row.tenant_id,
    name: row.name,
    kind: row.kind,
    state:
      row.membership_status === 'left'
        ? 'left'
        : row.tenant_status !== 'active'
          ? 'suspended'
          : row.user_status === 'invited'
            ? 'invited'
            : row.user_status === 'active'
              ? 'active'
              : 'suspended',
    requiresEnterpriseAuthentication: row.sso_required
  };
}

/** Persisted account participation; the existing directory remains the sole
 * role authority. Callers supply a session-verified source user, never an email.
 * State is rechecked on every operation rather than copied into session roles. */
export class AccountParticipationService {
  constructor(private readonly pool: Pool) {}

  /** Compatibility catalog containers are private only when the account owns
   * their sole subject. No tenant kind or selected UI context grants access. */
  async ownsResourceCatalog(
    actor: { tenantId: string; userId: string },
    options: { personalOnly?: boolean } = {}
  ): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM identity_accounts a
       JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
       JOIN identity_account_memberships m ON m.account_id=a.id AND m.user_id=u.id AND m.status='linked'
       JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active' AND NOT t.sso_required
       WHERE a.status='active' AND u.id=$2 AND u.tenant_id=$1
       AND (NOT $3::boolean OR t.kind='personal')
       AND NOT EXISTS (SELECT 1 FROM identity_users other WHERE other.tenant_id=u.tenant_id AND other.id<>u.id)`,
      [actor.tenantId, actor.userId, options.personalOnly === true]
    );
    return result.rowCount === 1;
  }

  async list(
    authenticatedUserId: IdentityAuthentication
  ): Promise<{ accountId: string; contexts: AccountWorkContext[] }> {
    const { accountId, independent } = await this.accountFor(authenticatedUserId);
    const result = await this.pool.query<ContextRow>(
      `${contextQuery} WHERE m.account_id=$1 AND ($2::boolean OR m.user_id=$3) ORDER BY m.linked_at, m.user_id`,
      [accountId, independent, typeof authenticatedUserId === 'string' ? authenticatedUserId : null]
    );
    const teams = await this.pool.query<{ user_id: string; id: string; name: string }>(
      `SELECT u.id AS user_id,t.id,t.name FROM identity_account_memberships m
       JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
       JOIN identity_tenants org ON org.id=m.tenant_id AND org.status='active'
       JOIN team_members tm ON tm.user_id=u.id
       JOIN teams t ON t.id=tm.team_id AND t.tenant_id=m.tenant_id
       WHERE m.account_id=$1 AND m.status='linked' AND ($2::boolean OR m.user_id=$3)
       ORDER BY t.name,t.id`,
      [accountId, independent, typeof authenticatedUserId === 'string' ? authenticatedUserId : null]
    );
    return {
      accountId,
      contexts: result.rows.map((row) => ({
        ...context(row),
        teams: teams.rows
          .filter((team) => team.user_id === row.user_id)
          .map(({ id, name }) => ({ id, name }))
      }))
    };
  }

  /**
   * Authoritative account of a linked legacy user — the read-only compat
   * resolution domains sealed a user subject against before the unified
   * account identity existed (AGENTS.md: 旧 userId 只作成员及历史引用，兼容
   * 入口必须显式解析权威 accountId). Null means unresolvable: the caller
   * must refuse, never fall back to the user id. Read-only admission rule —
   * exactly accountFor(), no context selection, no creation.
   */
  async accountOfUser(userId: string): Promise<string | null> {
    try {
      const { accountId } = await this.accountFor(userId);
      return accountId;
    } catch {
      return null;
    }
  }

  /**
   * Server-side recheck of an account-session proof → the authoritative
   * account id. The proof was verified at login; this re-reads the account,
   * the persistent session and its credential version so a revoked or
   * disabled account resolves to null (refuse, never a stale proof).
   */
  async accountOfAuthentication(source: AccountAuthentication): Promise<string | null> {
    const account = await readAuthenticatedAccount(this.pool, source);
    return account ? account.account_id : null;
  }

  /** Called inside the owning domain transaction. Locks the original account,
   * tenant and membership facts; it creates neither a grant nor a new identity. */
  async lockAuthorizationContexts(
    source: IdentityAuthentication,
    contextIds: readonly string[],
    client: PoolClient
  ): Promise<void> {
    const { accountId, independent } = await this.accountFor(source, client, true);
    const ids = [...new Set(contextIds)].sort();
    if (!independent && ids.some((id) => id !== source))
      throw new ParticipationError('account_authentication_required');
    // Match the account → tenant → member order used by membership governance.
    await client.query(
      `SELECT t.id FROM identity_tenants t
       WHERE t.id IN (SELECT m.tenant_id FROM identity_account_memberships m
         WHERE m.account_id=$1 AND m.user_id=ANY($2::text[])) ORDER BY t.id FOR SHARE`,
      [accountId, ids]
    );
    const current = await client.query(
      `SELECT m.user_id FROM identity_account_memberships m
       JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id
       JOIN identity_tenants t ON t.id=m.tenant_id
       WHERE m.account_id=$1 AND m.user_id=ANY($2::text[]) AND m.status='linked'
         AND u.status='active' AND t.status='active' AND NOT t.sso_required
       ORDER BY m.user_id FOR SHARE OF m,u`,
      [accountId, ids]
    );
    if (current.rows.length !== ids.length) throw new ParticipationError('context_unavailable');
  }

  /**
   * The account's canonical owner context — the sanctioned conversion for
   * legacy USER-scoped planes (artifact attribution, tenant placement) that
   * an account-keyed domain must cross at an explicit compat boundary.
   * Read-only: unlike ensureOwnerContext this never creates a user; null
   * means the account has no active linked owner context and the caller
   * must refuse.
   */
  async ownerContextOfAccount(
    accountId: string
  ): Promise<{ userId: string; tenantId: string } | null> {
    const result = await this.pool.query<{ user_id: string; tenant_id: string }>(
      `SELECT u.id AS user_id, u.tenant_id FROM identity_accounts a
       JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
       JOIN identity_account_memberships m ON m.account_id=a.id AND m.user_id=u.id AND m.status='linked'
       WHERE a.id=$1 AND a.status='active'`,
      [accountId]
    );
    const row = result.rows[0];
    return row ? { userId: row.user_id, tenantId: row.tenant_id } : null;
  }

  async resolve(
    authenticatedUserId: IdentityAuthentication,
    contextId: string
  ): Promise<{ accountId: string; userId: string; tenantId: string }> {
    const { accountId, independent } = await this.accountFor(authenticatedUserId);
    const result = await this.pool.query<ContextRow>(
      `${contextQuery} WHERE m.account_id=$1 AND m.user_id=$2`,
      [accountId, contextId]
    );
    const row = result.rows[0];
    if (!row) throw new ParticipationError('context_unavailable');
    if (!independent && row.user_id !== authenticatedUserId)
      throw new ParticipationError('account_authentication_required');
    const selected = context(row);
    if (selected.state === 'invited') throw new ParticipationError('context_pending');
    if (selected.state !== 'active') throw new ParticipationError('context_unavailable');
    // Legacy sessions contain no verified SSO assurance. An account link or
    // password login cannot satisfy the existing enterprise SSO requirement.
    if (selected.requiresEnterpriseAuthentication)
      throw new ParticipationError('enterprise_authentication_required');
    return { accountId, userId: row.user_id, tenantId: row.tenant_id };
  }

  async leave(authenticatedUserId: IdentityAuthentication, contextId: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { accountId, independent } = await this.accountFor(authenticatedUserId, client, true);
      if (!independent && contextId !== authenticatedUserId)
        throw new ParticipationError('account_authentication_required');
      const found = await client.query<ContextRow>(
        `${contextQuery} WHERE m.account_id=$1 AND m.user_id=$2`,
        [accountId, contextId]
      );
      let row = found.rows[0];
      if (!row) throw new ParticipationError('context_unavailable');
      if (row.kind !== 'organization' && row.kind !== 'team')
        throw new ParticipationError('personal_context_requires_deletion');
      // Match team governance's lock order: account, tenant, then member.
      // Locking a member before the team would deadlock a concurrent removal.
      await client.query('SELECT id FROM identity_tenants WHERE id=$1 FOR UPDATE', [row.tenant_id]);
      row = (
        await client.query<ContextRow>(
          `${contextQuery} WHERE m.account_id=$1 AND m.user_id=$2 FOR UPDATE OF m`,
          [accountId, contextId]
        )
      ).rows[0];
      if (!row) throw new ParticipationError('context_unavailable');
      if (row.membership_status === 'left') {
        await client.query('COMMIT');
        return;
      }
      const admins = await client.query<{ user_id: string }>(
        `SELECT u.id AS user_id FROM identity_users u
         JOIN identity_user_roles ur ON ur.user_id=u.id
         JOIN identity_roles r ON r.id=ur.role_id AND r.code='tenant_admin' AND NOT r.deleted
         JOIN identity_account_memberships m ON m.user_id=u.id AND m.status='linked'
         JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
         WHERE u.tenant_id=$1 AND u.status='active'`,
        [row.tenant_id]
      );
      if (admins.rows.length === 1 && admins.rows[0]?.user_id === contextId)
        throw new ParticipationError('last_administrator');
      await client.query(
        "UPDATE identity_account_memberships SET status='left', left_at=now() WHERE user_id=$1",
        [contextId]
      );
      await client.query(
        "UPDATE identity_users SET status='suspended', updated_at=now() WHERE id=$1",
        [contextId]
      );
      await client.query(
        'UPDATE identity_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
        [contextId]
      );
      if (row.kind === 'team')
        await client.query('UPDATE identity_team_spaces SET version=version+1 WHERE tenant_id=$1', [
          row.tenant_id
        ]);
      const actor = authenticationAudit(authenticatedUserId);
      await client.query(
        `INSERT INTO identity_audit_log(tenant_id, actor_user_id, action, resource_type, resource_id, payload, created_at,actor_kind,actor_subject_id)
         VALUES ($1,$2,'account.context.leave','identity_user',$3,$4,now(),$5,$6)`,
        [
          row.tenant_id,
          actor.userId,
          contextId,
          JSON.stringify({ accountId }),
          actor.kind,
          actor.subjectId
        ]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async accountFor(
    userId: IdentityAuthentication,
    connection: Pool | PoolClient = this.pool,
    lock = false
  ): Promise<{ accountId: string; independent: boolean }> {
    if (typeof userId !== 'string') {
      const account = await readAuthenticatedAccount(connection, userId, lock);
      if (!account) throw new ParticipationError('context_unavailable');
      return { accountId: account.account_id, independent: true };
    }
    const result = await connection.query<{ account_id: string; independent: boolean }>(
      `SELECT m.account_id, (a.owner_user_id=m.user_id AND a.authentication_mode='account') AS independent FROM identity_account_memberships m
       JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
       JOIN identity_users u ON u.id=m.user_id AND u.status='active'
       LEFT JOIN identity_tenants t ON t.id=m.tenant_id
       WHERE m.user_id=$1 AND m.status='linked'
       AND (t.status='active' OR m.tenant_id='')${lock ? ' FOR UPDATE OF a' : ''}`,
      [userId]
    );
    const row = result.rows[0];
    if (!row) throw new ParticipationError('context_unavailable');
    return { accountId: row.account_id, independent: row.independent };
  }
}
const contextQuery = `SELECT m.user_id, m.account_id, m.tenant_id, m.status AS membership_status,
  u.status AS user_status, COALESCE(t.name, 'Platform') AS name,
  COALESCE(t.kind, 'platform') AS kind, COALESCE(t.status, CASE WHEN m.tenant_id='' THEN 'active' ELSE 'unknown' END) AS tenant_status,
  COALESCE(t.sso_required, false) AS sso_required
  FROM identity_account_memberships m
  JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id
  LEFT JOIN identity_tenants t ON t.id=m.tenant_id`;
