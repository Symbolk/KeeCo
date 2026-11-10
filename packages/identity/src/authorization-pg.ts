import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import {
  bindIdentityGovernanceEvidence,
  readIdentityRoleBindings
} from './governance-bindings-pg.js';
import { authorizationBasisRefSchema, type AuthorizationBasisRef } from '@keeco/contracts';
import {
  identityGovernanceAuthoritySchema,
  identityGovernanceReceipt,
  verifyIdentityGovernanceEvidence,
  type IdentityGovernanceReceipt
} from './governance-evidence.js';
import {
  isTenantRoleTemplate,
  type DirectoryTx,
  type EffectiveAccess,
  type IdentityAuditEntry,
  type IdentityAuditWriter,
  type IdentityTransactor,
  type PermissionDirectoryEntry,
  type RoleDirectoryEntry,
  type RoleDirectoryStore,
  type RoleScope,
  type TenantRoleAssignmentInput,
  type TenantRoleDefinitionInput,
  type TenantKind,
  type TenantStatusView
} from './role-directory.js';

/**
 * PostgreSQL role/permission directory — the production authority, ported
 * statement-for-statement from the legacy identity repository
 * (`internal/modules/identity/repository/postgres/role.go`):
 *
 * - effective roles/permissions are the UNION of direct bindings and active
 *   tenant-scope custom-role templates. The template branches are
 *   FAIL-CLOSED: the mapped role must be tenant-scoped, so a corrupted
 *   tenant-role row (platform-role or unknown template) contributes nothing
 *   at read time — the 0279 CHECK is the write-side backstop, not the
 *   authority;
 * - `ReplaceUserRoles` is delete + insert with the legacy rowCount guards,
 *   runs ONLY inside a caller transaction, and row-locks the target user
 *   first: an empty set only succeeds when bindings existed, a short insert
 *   (unknown/deleted role id, user not in tenant) fails the whole call, and
 *   two concurrent replacements of one user serialize instead of leaving a
 *   union of both sets;
 * - the tenant guard (`u.tenant_id = $1 AND u.status <> 'archived'`) keeps
 *   bindings inside the actor's tenant; the legacy soft-delete flag maps to
 *   the archived status here. `$1 = ''` addresses the platform anchor (the
 *   legacy `tenant_id IS NULL` system users): direct bindings only, no
 *   tenant-row gate.
 *
 * P01b addition over the legacy port: the `identity_users.roles` jsonb
 * projection is rewritten from the binding rows inside the same
 * transaction, so the compatibility view can never drift and can never
 * grant anything the binding authority did not.
 */

interface RoleRow extends QueryResultRow {
  id: string;
  code: string;
  name: string;
  scope: RoleScope;
  created_at: Date;
}

interface PermissionRow extends QueryResultRow {
  id: string;
  code: string;
  name: string;
  created_at: Date;
}

const LIST_ROLES_SQL = `
  SELECT id, code, name, scope, created_at
  FROM identity_roles
  WHERE NOT deleted
  ORDER BY code`;

const ROLES_BY_CODES_SQL = `
  SELECT id, code, name, scope, created_at
  FROM identity_roles
  WHERE code = ANY($1) AND NOT deleted
  ORDER BY code`;

const LIST_PERMISSIONS_SQL = `
  SELECT id, code, name, created_at
  FROM identity_permissions
  ORDER BY code`;

const GET_PERMISSION_BY_CODE_SQL = `
  SELECT id, code, name, created_at
  FROM identity_permissions
  WHERE code = $1`;

const GET_TENANT_STATUS_SQL = `SELECT status FROM identity_tenants WHERE id = $1`;

const EFFECTIVE_ROLES_SQL = `
  SELECT effective.code FROM (
    SELECT r.code
    FROM identity_roles r
    JOIN identity_user_roles ur ON ur.role_id = r.id
    JOIN identity_users u ON u.id = ur.user_id
    WHERE u.tenant_id = $1 AND u.id = $2 AND u.status <> 'archived' AND NOT r.deleted
    UNION
    SELECT mapped.code
    FROM identity_tenant_role_assignments assignment
    JOIN identity_tenant_roles role
      ON role.id = assignment.role_id
     AND role.tenant_id = assignment.tenant_id
     AND role.status = 'active'
    JOIN identity_roles mapped
      ON mapped.code = role.permission_template
     AND mapped.scope = 'tenant'
     AND NOT mapped.deleted
    WHERE assignment.tenant_id = $1
      AND assignment.user_id = $2
      AND assignment.status = 'active'
      AND assignment.scope = 'tenant'
      AND role.permission_template <> 'none'
  ) effective
  ORDER BY effective.code`;

const EFFECTIVE_PERMISSIONS_SQL = `
  SELECT effective.code FROM (
    SELECT p.code
    FROM identity_permissions p
    JOIN identity_role_permissions rp ON rp.permission_id = p.id
    JOIN identity_user_roles ur ON ur.role_id = rp.role_id
    JOIN identity_roles r ON r.id = ur.role_id AND NOT r.deleted
    JOIN identity_users u ON u.id = ur.user_id
    WHERE u.tenant_id = $1 AND u.id = $2 AND u.status <> 'archived'
    UNION
    SELECT permission.code
    FROM identity_tenant_role_assignments assignment
    JOIN identity_tenant_roles tenant_role
      ON tenant_role.id = assignment.role_id
     AND tenant_role.tenant_id = assignment.tenant_id
     AND tenant_role.status = 'active'
    JOIN identity_roles mapped_role
      ON mapped_role.code = tenant_role.permission_template
     AND mapped_role.scope = 'tenant'
     AND NOT mapped_role.deleted
    JOIN identity_role_permissions mapped_grant ON mapped_grant.role_id = mapped_role.id
    JOIN identity_permissions permission ON permission.id = mapped_grant.permission_id
    WHERE assignment.tenant_id = $1
      AND assignment.user_id = $2
      AND assignment.status = 'active'
      AND assignment.scope = 'tenant'
      AND tenant_role.permission_template <> 'none'
  ) effective
  ORDER BY effective.code`;

/** Row-locks the governance subject by id for this transaction (FOR UPDATE). */
const LOCK_GOVERNANCE_SUBJECT_SQL = `
  SELECT u.id
  FROM identity_users u
  WHERE u.id = $1
  FOR UPDATE`;

const LOCK_GOVERNANCE_TENANT_SQL = `
  SELECT t.id FROM identity_tenants t JOIN identity_users u ON u.tenant_id=t.id
  WHERE u.id=$1 FOR UPDATE OF t`;

const DELETE_USER_ROLES_SQL = `
  DELETE FROM identity_user_roles ur
  USING identity_users u
  WHERE ur.user_id = u.id AND u.tenant_id = $1 AND u.id = $2 AND u.status <> 'archived'`;

const INSERT_USER_ROLES_SQL = `
  INSERT INTO identity_user_roles (user_id, role_id)
  SELECT u.id, r.id
  FROM identity_users u
  JOIN identity_roles r ON r.id = ANY($3) AND NOT r.deleted
  WHERE u.tenant_id = $1 AND u.id = $2 AND u.status <> 'archived'`;

/** Rewrites the compat projection from the binding rows on the same tx. */
const REWRITE_ROLES_PROJECTION_SQL = `
  UPDATE identity_users u
  SET roles = COALESCE((
        SELECT jsonb_agg(r.code ORDER BY r.code)
        FROM identity_user_roles ur
        JOIN identity_roles r ON r.id = ur.role_id
        WHERE ur.user_id = u.id
      ), '[]'::jsonb),
      updated_at = now()
  WHERE u.id = $1`;

const UPSERT_TENANT_ROLE_SQL = `
  INSERT INTO identity_tenant_roles (id, tenant_id, name, permission_template, status)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (id) DO UPDATE SET
    tenant_id = EXCLUDED.tenant_id,
    name = EXCLUDED.name,
    permission_template = EXCLUDED.permission_template,
    status = EXCLUDED.status
  WHERE identity_tenant_roles.tenant_id = EXCLUDED.tenant_id`;

const UPSERT_TENANT_ROLE_ASSIGNMENT_SQL = `
  INSERT INTO identity_tenant_role_assignments (tenant_id, user_id, role_id, scope, status)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (tenant_id, user_id, role_id) DO UPDATE SET
    scope = EXCLUDED.scope,
    status = EXCLUDED.status`;

/** Concrete transaction handle carrying the checked-out client. */
export interface PgDirectoryTx extends DirectoryTx {
  readonly client: PoolClient;
}

/**
 * Recognize this backend's own transaction handle. Null, undefined and
 * non-objects are rejected WITHOUT touching the `in` operator (which would
 * throw a native TypeError and disguise a mis-wired caller as a crash) and
 * before any SQL runs.
 */
function isPgDirectoryTx(tx: unknown): tx is PgDirectoryTx {
  return typeof tx === 'object' && tx !== null && 'client' in tx;
}

/** Pool or transaction client, narrowed to the constant-SQL call shape. */
interface Executor {
  query<R extends QueryResultRow>(sql: string, values: readonly unknown[]): Promise<QueryResult<R>>;
}

export class PgRoleDirectoryStore implements RoleDirectoryStore {
  constructor(private readonly pool: Pool) {}

  /** Evidence for current original bindings; callers still use the original authorization decision. */
  async governanceEvidence(tenantId: string, userId: string, tx?: DirectoryTx) {
    const db = this.executor(tx) as Pick<Pool, 'query'>;
    return readIdentityRoleBindings(db, tenantId, userId, (ref) =>
      new PgIdentityAuditWriter().readGovernanceEvidence(db, ref)
    );
  }

  async governanceAuthority(tenantId: string, userId: string, tx?: DirectoryTx) {
    const db = this.executor(tx);
    const bindings = await this.governanceEvidence(tenantId, userId, tx);
    const roles = await db.query(
      `SELECT r.id,r.code,r.scope,
        COALESCE(jsonb_agg(jsonb_build_object('id',p.id,'code',p.code) ORDER BY p.id)
          FILTER (WHERE p.id IS NOT NULL),'[]'::jsonb) AS permissions
       FROM identity_roles r LEFT JOIN identity_role_permissions rp ON rp.role_id=r.id
       LEFT JOIN identity_permissions p ON p.id=rp.permission_id
       WHERE r.code=ANY($1) AND NOT r.deleted
       GROUP BY r.id,r.code,r.scope ORDER BY r.id`,
      [[...new Set(bindings.map((binding) => binding.roleCode))]]
    );
    return identityGovernanceAuthoritySchema.parse({ bindings, roles: roles.rows });
  }

  private executor(tx?: DirectoryTx): Executor {
    if (tx === undefined) return this.pool;
    if (!isPgDirectoryTx(tx))
      throw new Error('foreign transaction handle passed to PgRoleDirectoryStore');
    return tx.client;
  }

  /** Mutations run on a caller transaction or not at all. */
  private mutationExecutor(tx: DirectoryTx): Executor {
    if (!isPgDirectoryTx(tx))
      throw new Error('transaction handle required by PgRoleDirectoryStore');
    return tx.client;
  }

  async listRoles(): Promise<RoleDirectoryEntry[]> {
    const result = await this.pool.query<RoleRow>(LIST_ROLES_SQL);
    return result.rows.map(toRoleEntry);
  }

  async listPermissions(): Promise<PermissionDirectoryEntry[]> {
    const result = await this.pool.query<PermissionRow>(LIST_PERMISSIONS_SQL);
    return result.rows.map(toPermissionEntry);
  }

  async getRolesByCodes(codes: readonly string[]): Promise<RoleDirectoryEntry[]> {
    if (codes.length === 0) return [];
    const result = await this.pool.query<RoleRow>(ROLES_BY_CODES_SQL, [[...codes]]);
    return result.rows.map(toRoleEntry);
  }

  async getPermissionByCode(code: string): Promise<PermissionDirectoryEntry | null> {
    const result = await this.pool.query<PermissionRow>(GET_PERMISSION_BY_CODE_SQL, [code]);
    return result.rows[0] ? toPermissionEntry(result.rows[0]) : null;
  }

  async effectiveAccess(
    tenantId: string,
    userId: string,
    tx?: DirectoryTx
  ): Promise<EffectiveAccess> {
    const executor = this.executor(tx);
    const roles = await executor.query<{ code: string }>(EFFECTIVE_ROLES_SQL, [tenantId, userId]);
    const permissions = await executor.query<{ code: string }>(EFFECTIVE_PERMISSIONS_SQL, [
      tenantId,
      userId
    ]);
    return {
      roles: roles.rows.map((row) => row.code),
      permissions: permissions.rows.map((row) => row.code)
    };
  }

  async effectivePermissions(
    tenantId: string,
    userId: string,
    tx?: DirectoryTx
  ): Promise<string[]> {
    // One statement: the authorize() decision reads a single consistent
    // snapshot instead of joining two separate reads.
    const result = await this.executor(tx).query<{ code: string }>(EFFECTIVE_PERMISSIONS_SQL, [
      tenantId,
      userId
    ]);
    return result.rows.map((row) => row.code);
  }

  async getTenantStatus(tenantId: string): Promise<TenantStatusView> {
    const result = await this.pool.query<{ status: TenantStatusView }>(GET_TENANT_STATUS_SQL, [
      tenantId
    ]);
    const row = result.rows[0];
    return row ? row.status : null;
  }

  async getTenantKind(tenantId: string, tx?: DirectoryTx): Promise<TenantKind | null> {
    // to_jsonb projection instead of a direct column reference: on pre-0073
    // schemas (no kind column — the fractal did not exist yet) the ->> lookup
    // answers NULL instead of raising 42703, which would poison the enclosing
    // governance transaction. NULL reads as unknown; the guard only tightens
    // on an explicit 'personal'.
    const result = await this.executor(tx).query<{ kind: TenantKind | null }>(
      `SELECT to_jsonb(t) ->> 'kind' AS kind FROM identity_tenants t WHERE id = $1`,
      [tenantId]
    );
    const row = result.rows[0];
    return (row?.kind as TenantKind | undefined) ?? null;
  }

  async lockGovernanceSubject(userId: string, tx: DirectoryTx): Promise<boolean> {
    // Match membership/closure ordering before locking an actor or target.
    await this.mutationExecutor(tx).query(LOCK_GOVERNANCE_TENANT_SQL, [userId]);
    const result = await this.mutationExecutor(tx).query(LOCK_GOVERNANCE_SUBJECT_SQL, [userId]);
    return (result.rowCount ?? 0) > 0;
  }

  async replaceUserRoles(input: {
    tenantId: string;
    userId: string;
    roleIds: readonly string[];
    tx: DirectoryTx;
  }): Promise<void> {
    const { tenantId, userId, roleIds, tx } = input;
    const executor = this.mutationExecutor(tx);
    await executor.query(LOCK_GOVERNANCE_TENANT_SQL, [userId]);
    // Serialize concurrent replacements of this user: the row lock holds to
    // the transaction's end, so delete+insert is one visible unit and two
    // racing replacements can never leave the union of both sets. Tenant
    // containment is enforced by the DELETE/INSERT guards below, not by the
    // lock itself.
    const locked = await executor.query(LOCK_GOVERNANCE_SUBJECT_SQL, [userId]);
    if ((locked.rowCount ?? 0) === 0) throw new Error('User not found');
    const deleted = await executor.query(DELETE_USER_ROLES_SQL, [tenantId, userId]);
    // Legacy no-op guard: an empty set only succeeds when bindings existed.
    // Removing the last binding is a real, audited change (audit upstream);
    // the projection rewrite below still applies either way.
    if (roleIds.length === 0 && deleted.rowCount === 0) throw new Error('User not found');
    if (roleIds.length > 0) {
      const inserted = await executor.query(INSERT_USER_ROLES_SQL, [
        tenantId,
        userId,
        [...roleIds]
      ]);
      if (inserted.rowCount !== roleIds.length) throw new Error('Unknown role id or user');
    }
    const projected = await executor.query(REWRITE_ROLES_PROJECTION_SQL, [userId]);
    if (projected.rowCount === 0) throw new Error('User not found');
  }

  async defineTenantRole(input: TenantRoleDefinitionInput, tx: DirectoryTx): Promise<void> {
    // Domain-side validation first; the 0279 CHECK is the DB backstop.
    if (input.tenantId === '') throw new Error('tenant id required for tenant roles');
    if (!isTenantRoleTemplate(input.permissionTemplate)) {
      throw new Error(`invalid permission template: ${input.permissionTemplate}`);
    }
    const result = await this.mutationExecutor(tx).query(UPSERT_TENANT_ROLE_SQL, [
      input.id,
      input.tenantId,
      input.name,
      input.permissionTemplate,
      input.status
    ]);
    if (result.rowCount !== 1) throw new Error('tenant_role_scope_mismatch');
  }

  async assignTenantRole(input: TenantRoleAssignmentInput, tx: DirectoryTx): Promise<void> {
    if (input.tenantId === '') throw new Error('tenant id required for tenant role assignments');
    await this.mutationExecutor(tx).query(UPSERT_TENANT_ROLE_ASSIGNMENT_SQL, [
      input.tenantId,
      input.userId,
      input.roleId,
      input.scope,
      input.status
    ]);
  }
}

function toRoleEntry(row: RoleRow): RoleDirectoryEntry {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    scope: row.scope,
    createdAt: row.created_at.toISOString()
  };
}

function toPermissionEntry(row: PermissionRow): PermissionDirectoryEntry {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    createdAt: row.created_at.toISOString()
  };
}

export class PgIdentityTransactor implements IdentityTransactor {
  constructor(private readonly pool: Pool) {}

  async within<T>(work: (tx: DirectoryTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work({ directoryTx: 'identity-directory-tx', client } as PgDirectoryTx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Connection is being discarded; the original failure is the answer.
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

/**
 * Persistent, transactional audit log. The transaction handle is REQUIRED
 * and must be a directory transaction: an audit row that can land on another
 * connection is not atomic with the mutation it witnesses, so a mis-wired
 * caller is rejected instead of silently degrading.
 */
export class PgIdentityAuditWriter implements IdentityAuditWriter {
  /** Strictly transactional: construct with no pool — every record rides the
   * caller's transaction, which is the only connection it may write on. */
  constructor() {}

  async record(entry: IdentityAuditEntry, tx: DirectoryTx): Promise<IdentityGovernanceReceipt> {
    if (!isPgDirectoryTx(tx))
      throw new Error('transaction handle required by PgIdentityAuditWriter');
    const client = tx.client;
    entry = structuredClone(entry);
    const result = await client.query<{ id: string }>(
      `INSERT INTO identity_audit_log
         (tenant_id, actor_user_id, action, resource_type, resource_id, ip_address, user_agent, payload, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id::text`,
      [
        entry.tenantId,
        entry.actorUserId,
        entry.action,
        entry.resourceType,
        entry.resourceId,
        entry.ipAddress,
        entry.userAgent,
        JSON.stringify(entry.payload),
        entry.at
      ]
    );
    const receipt = identityGovernanceReceipt(result.rows[0]!.id, entry);
    if (receipt.status === 'recorded') {
      const snapshot = await this.readGovernanceEvidence(client, receipt.basis);
      if (!snapshot) throw new Error('identity_governance_evidence_changed');
      await bindIdentityGovernanceEvidence(client, receipt.basis, snapshot);
      if (!(await this.readGovernanceEvidence(client, receipt.basis)))
        throw new Error('identity_governance_evidence_changed');
    }
    return receipt;
  }

  /** Internal history read. The caller must authorize access; no current rights are inferred. */
  async readGovernanceEvidence(pool: Pick<Pool, 'query'>, ref: AuthorizationBasisRef) {
    const parsed = authorizationBasisRefSchema.safeParse(structuredClone(ref));
    if (!parsed.success || parsed.data.authority !== 'account' || parsed.data.domain !== 'identity')
      return null;
    ref = parsed.data;
    const row = (
      await pool.query(
        'SELECT * FROM identity_audit_log WHERE id::text=$1 AND tenant_id=$2 AND actor_user_id=$3',
        [ref.id, ref.scope.tenantId, ref.scope.userId]
      )
    ).rows[0];
    if (!row) return null;
    return verifyIdentityGovernanceEvidence(ref, {
      tenantId: row.tenant_id,
      actorUserId: row.actor_user_id,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      payload: row.payload,
      at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at
    });
  }
}
