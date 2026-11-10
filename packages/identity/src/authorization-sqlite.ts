import { newEntityId } from '@keeco/ids';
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
  type TenantKind,
  type TenantRoleAssignmentInput,
  type TenantRoleDefinitionInput,
  type TenantStatusView
} from './role-directory.js';
import type { SqliteOwnerDatabase, SqliteOwnerStatement } from './account-store-sqlite.js';

/**
 * SQLite role/permission directory (T04) — the same authority contract as
 * PgRoleDirectoryStore, expressed in the single-owner batch model:
 *
 * - PG's interactive `BEGIN … FOR UPDATE … COMMIT` becomes a STAGED batch:
 *   mutations append statements (with in-batch `expectRows` existence/CAS
 *   guards that replace the rowCount checks) to the directory handle, and
 * `within()` commits them as ONE `transaction([...])` batch. Work that throws
 *   commits nothing — all-or-nothing, like a rolled-back PG transaction.
 * - PG's row locks become the `identity-governance` coordination key: every
 *   governance transaction is serialized end-to-end, and the owner's
 *   single-writer batches make the guards authoritative even against writers
 *   on other keys. A stale read can never commit an invalid write: the guard
 *   statements run inside the same batch as the writes they protect.
 * - Reads passed a tx see COMMITTED state (staged statements apply atomically
 *   at commit); the template branches stay fail-closed exactly like PG: the
 *   mapped role must be tenant-scoped, non-deleted, and the template non-none.
 */

/**
 * Staged directory transaction. Mutations stage statements; the transactor
 * commits the whole batch when `within()`'s work succeeds.
 */
export interface SqliteDirectoryTx extends DirectoryTx {
  readonly backend: 'sqlite';
  stage(statements: readonly SqliteOwnerStatement[]): void;
}

class StagedDirectoryTx implements SqliteDirectoryTx {
  readonly directoryTx = 'identity-directory-tx' as const;
  readonly backend = 'sqlite' as const;
  readonly statements: SqliteOwnerStatement[] = [];
  stage(statements: readonly SqliteOwnerStatement[]): void {
    this.statements.push(...statements);
  }
}

/** Recognize this backend's own handle; foreign handles are rejected. */
function isSqliteDirectoryTx(tx: unknown): tx is SqliteDirectoryTx {
  return (
    typeof tx === 'object' &&
    tx !== null &&
    (tx as { directoryTx?: unknown }).directoryTx === 'identity-directory-tx' &&
    (tx as { backend?: unknown }).backend === 'sqlite'
  );
}

export class SqliteIdentityTransactor implements IdentityTransactor {
  constructor(private readonly db: SqliteOwnerDatabase) {}

  async within<T>(work: (tx: DirectoryTx) => Promise<T>): Promise<T> {
    // The coordination key is the governance lock: every directory
    // transaction serializes against every other, and the staged batch is
    // committed atomically only when the work completes.
    return this.db.coordinate('identity-governance', async () => {
      const tx = new StagedDirectoryTx();
      const result = await work(tx);
      if (tx.statements.length > 0) await this.db.transaction(tx.statements);
      return result;
    });
  }
}

/**
 * Transactional audit on the local authority. Strictly staged: the handle is
 * REQUIRED and must be this backend's — an audit row that could land outside
 * the mutation's batch is not atomic with the mutation it witnesses.
 */
export class SqliteIdentityAuditWriter implements IdentityAuditWriter {
  async record(entry: IdentityAuditEntry, tx: DirectoryTx): Promise<void> {
    if (!isSqliteDirectoryTx(tx)) {
      throw new Error('transaction handle required by SqliteIdentityAuditWriter');
    }
    tx.stage([
      {
        sql: `INSERT INTO identity_audit_log
           (tenant_id, actor_user_id, action, resource_type, resource_id, ip_address, user_agent, payload, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        params: [
          entry.tenantId,
          entry.actorUserId,
          entry.action,
          entry.resourceType,
          entry.resourceId,
          entry.ipAddress ?? null,
          entry.userAgent ?? null,
          JSON.stringify(entry.payload),
          entry.at
        ]
      }
    ]);
  }
}

const EFFECTIVE_ROLES_SQL = `
  SELECT effective.code FROM (
    SELECT r.code
    FROM identity_roles r
    JOIN identity_user_roles ur ON ur.role_id = r.id
    JOIN identity_users u ON u.id = ur.user_id
    WHERE u.tenant_id = ? AND u.id = ? AND u.status <> 'archived' AND r.deleted=0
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
     AND mapped.deleted=0
    WHERE assignment.tenant_id = ?
      AND assignment.user_id = ?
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
    JOIN identity_roles r ON r.id = ur.role_id AND r.deleted=0
    JOIN identity_users u ON u.id = ur.user_id
    WHERE u.tenant_id = ? AND u.id = ? AND u.status <> 'archived'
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
     AND mapped_role.deleted=0
    JOIN identity_role_permissions mapped_grant ON mapped_grant.role_id = mapped_role.id
    JOIN identity_permissions permission ON permission.id = mapped_grant.permission_id
    WHERE assignment.tenant_id = ?
      AND assignment.user_id = ?
      AND assignment.status = 'active'
      AND assignment.scope = 'tenant'
      AND tenant_role.permission_template <> 'none'
  ) effective
  ORDER BY effective.code`;

type Row = Record<string, string | number | null | Uint8Array>;

function toRoleEntry(row: Row): RoleDirectoryEntry {
  return {
    id: String(row['id']),
    code: String(row['code']),
    name: String(row['name']),
    scope: String(row['scope']) as RoleScope,
    createdAt: String(row['created_at'])
  };
}

function toPermissionEntry(row: Row): PermissionDirectoryEntry {
  return {
    id: String(row['id']),
    code: String(row['code']),
    name: String(row['name']),
    createdAt: String(row['created_at'])
  };
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(',');
}

export class SqliteRoleDirectoryStore implements RoleDirectoryStore {
  constructor(private readonly db: SqliteOwnerDatabase) {}

  private staged(tx: DirectoryTx): SqliteDirectoryTx {
    if (!isSqliteDirectoryTx(tx)) {
      throw new Error('transaction handle required by SqliteRoleDirectoryStore');
    }
    return tx;
  }

  /** Reads accept only this backend's handle (or none), never a foreign one. */
  private readHandle(tx?: DirectoryTx): void {
    if (tx !== undefined && !isSqliteDirectoryTx(tx)) {
      throw new Error('foreign transaction handle passed to SqliteRoleDirectoryStore');
    }
  }

  async listRoles(): Promise<RoleDirectoryEntry[]> {
    const result = await this.db.query(
      'SELECT id,code,name,scope,created_at FROM identity_roles WHERE deleted=0 ORDER BY code'
    );
    return result.rows.map(toRoleEntry);
  }

  async listPermissions(): Promise<PermissionDirectoryEntry[]> {
    const result = await this.db.query(
      'SELECT id,code,name,created_at FROM identity_permissions ORDER BY code'
    );
    return result.rows.map(toPermissionEntry);
  }

  async getRolesByCodes(codes: readonly string[]): Promise<RoleDirectoryEntry[]> {
    if (codes.length === 0) return [];
    const result = await this.db.query(
      `SELECT id,code,name,scope,created_at FROM identity_roles WHERE code IN (${placeholders(
        codes.length
      )}) AND deleted=0 ORDER BY code`,
      [...codes]
    );
    return result.rows.map(toRoleEntry);
  }

  async getPermissionByCode(code: string): Promise<PermissionDirectoryEntry | null> {
    const row = (
      await this.db.query('SELECT id,code,name,created_at FROM identity_permissions WHERE code=?', [
        code
      ])
    ).rows[0];
    return row ? toPermissionEntry(row) : null;
  }

  /**
   * Reads see committed state; the optional handle is accepted for signature
   * parity with the PG store (governance re-reads inside its coordination
   * window). Staged mutations become visible atomically at commit — every
   * mutation carries its own in-batch guards, so a decision read can never
   * enable an invalid write.
   */
  async effectiveAccess(
    tenantId: string,
    userId: string,
    tx?: DirectoryTx
  ): Promise<EffectiveAccess> {
    this.readHandle(tx);
    const roles = await this.db.query(EFFECTIVE_ROLES_SQL, [tenantId, userId, tenantId, userId]);
    const permissions = await this.db.query(EFFECTIVE_PERMISSIONS_SQL, [
      tenantId,
      userId,
      tenantId,
      userId
    ]);
    return {
      roles: roles.rows.map((row) => String(row['code'])),
      permissions: permissions.rows.map((row) => String(row['code']))
    };
  }

  async effectivePermissions(
    tenantId: string,
    userId: string,
    tx?: DirectoryTx
  ): Promise<string[]> {
    this.readHandle(tx);
    const result = await this.db.query(EFFECTIVE_PERMISSIONS_SQL, [
      tenantId,
      userId,
      tenantId,
      userId
    ]);
    return result.rows.map((row) => String(row['code']));
  }

  async getTenantStatus(tenantId: string): Promise<TenantStatusView> {
    const row = (await this.db.query('SELECT status FROM identity_tenants WHERE id=?', [tenantId]))
      .rows[0];
    return row ? (String(row['status']) as TenantStatusView) : null;
  }

  async getTenantKind(tenantId: string, tx?: DirectoryTx): Promise<TenantKind | null> {
    this.readHandle(tx);
    const row = (await this.db.query('SELECT kind FROM identity_tenants WHERE id=?', [tenantId]))
      .rows[0];
    const kind = row?.['kind'];
    return kind === null || kind === undefined ? null : (String(kind) as TenantKind);
  }

  /**
   * The coordination key IS the lock on SQLite: within() serializes the whole
   * governance transaction. The existence answer drives the caller's control
   * flow (same boolean as PG); the tenant anchor is verified from the batch
   * guards of whatever write follows, from the batch's own facts.
   */
  async lockGovernanceSubject(userId: string, tx: DirectoryTx): Promise<boolean> {
    this.staged(tx);
    const row = (await this.db.query('SELECT id FROM identity_users WHERE id=?', [userId])).rows[0];
    return row !== undefined;
  }

  async replaceUserRoles(input: {
    tenantId: string;
    userId: string;
    roleIds: readonly string[];
    tx: DirectoryTx;
  }): Promise<void> {
    const { tenantId, userId, roleIds, tx } = input;
    const staged = this.staged(tx);
    const statements: SqliteOwnerStatement[] = [
      // Subject guard: user must exist in this tenant, not archived.
      {
        sql: "SELECT 1 FROM identity_users WHERE tenant_id=? AND id=? AND status<>'archived'",
        params: [tenantId, userId],
        expectRows: 1
      }
    ];
    // Legacy no-op guard: an empty set only succeeds when bindings existed.
    if (roleIds.length === 0) {
      statements.push({
        sql: `SELECT 1 FROM identity_user_roles ur JOIN identity_users u ON u.id=ur.user_id
              WHERE ur.user_id=? AND u.tenant_id=?`,
        params: [userId, tenantId],
        expectRows: 1
      });
    }
    statements.push({
      sql: `DELETE FROM identity_user_roles WHERE user_id IN (
              SELECT id FROM identity_users WHERE tenant_id=? AND id=? AND status<>'archived')`,
      params: [tenantId, userId]
    });
    if (roleIds.length > 0) {
      // Short insert (unknown/deleted role id, user not in tenant) fails the
      // whole batch — same contract as PG's rowCount check.
      statements.push({
        sql: `INSERT INTO identity_user_roles(user_id,role_id)
              SELECT u.id,r.id FROM identity_users u
              JOIN identity_roles r ON r.id IN (${placeholders(roleIds.length)}) AND r.deleted=0
              WHERE u.tenant_id=? AND u.id=? AND u.status<>'archived'
              ON CONFLICT DO NOTHING`,
        params: [...roleIds, tenantId, userId],
        expectRows: roleIds.length
      });
    }
    // Compat projection rewrite, derived from the binding rows in the same batch.
    statements.push({
      sql: "UPDATE identity_users SET roles=COALESCE((SELECT json_group_array(code) FROM (SELECT r.code FROM identity_user_roles ur JOIN identity_roles r ON r.id=ur.role_id WHERE ur.user_id=? ORDER BY r.code)),'[]'),updated_at=? WHERE id=?",
      params: [userId, new Date().toISOString(), userId],
      expectRows: 1
    });
    staged.stage(statements);
  }

  async defineTenantRole(input: TenantRoleDefinitionInput, tx: DirectoryTx): Promise<void> {
    if (input.tenantId === '') throw new Error('tenant id required for tenant roles');
    if (!isTenantRoleTemplate(input.permissionTemplate)) {
      throw new Error(`invalid permission template: ${input.permissionTemplate}`);
    }
    this.staged(tx).stage([
      {
        sql: `INSERT INTO identity_tenant_roles(id,tenant_id,name,permission_template,status,created_at)
              VALUES (?,?,?,?,?,?)
              ON CONFLICT(id) DO UPDATE SET tenant_id=excluded.tenant_id,name=excluded.name,
                permission_template=excluded.permission_template,status=excluded.status`,
        params: [
          input.id,
          input.tenantId,
          input.name,
          input.permissionTemplate,
          input.status,
          new Date().toISOString()
        ]
      }
    ]);
  }

  async assignTenantRole(input: TenantRoleAssignmentInput, tx: DirectoryTx): Promise<void> {
    if (input.tenantId === '') throw new Error('tenant id required for tenant role assignments');
    this.staged(tx).stage([
      {
        sql: `INSERT INTO identity_tenant_role_assignments(id,tenant_id,user_id,role_id,scope,status,created_at)
              VALUES (?,?,?,?,?,?,?)
              ON CONFLICT(tenant_id,user_id,role_id) DO UPDATE SET scope=excluded.scope,status=excluded.status`,
        params: [
          newEntityId(),
          input.tenantId,
          input.userId,
          input.roleId,
          input.scope,
          input.status,
          new Date().toISOString()
        ]
      }
    ]);
  }
}
