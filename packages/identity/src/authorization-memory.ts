import type { InMemoryIdentityStore } from './memory.js';
import { newEntityId } from '@keeco/ids';
import type { AuthorizationBasisRef } from '@keeco/contracts';
import {
  identityGovernanceReceipt,
  verifyIdentityGovernanceEvidence,
  type IdentityGovernanceReceipt
} from './governance-evidence.js';
import {
  PERMISSION_DEFINITIONS,
  ROLE_DEFINITIONS,
  ROLE_PERMISSION_GRANTS,
  isTenantRoleTemplate,
  type DirectoryTx,
  type EffectiveAccess,
  type IdentityAuditEntry,
  type IdentityAuditWriter,
  type IdentityTransactor,
  type PermissionDefinition,
  type PermissionDirectoryEntry,
  type RoleDirectoryEntry,
  type RoleDirectoryStore,
  type TenantRoleAssignmentInput,
  type TenantKind,
  type TenantRoleDefinitionInput,
  type TenantStatusView
} from './role-directory.js';

/**
 * In-memory role/permission directory — the behavioral-test and
 * no-database backend, seeded from the exported legacy final matrix. The
 * PostgreSQL directory is the production authority; this implementation
 * mirrors its semantics (scope/active/template filtering with fail-closed
 * reads, the replace no-op guard, mandatory transaction handles, staged
 * transactions with rollback).
 */

interface TenantRoleRow {
  id: string;
  tenantId: string;
  name: string;
  permissionTemplate: string;
  status: 'active' | 'inactive';
}

interface TenantRoleAssignmentRow {
  tenantId: string;
  userId: string;
  roleId: string;
  scope: 'tenant' | 'team';
  status: 'active' | 'inactive';
}

/**
 * Staged memory transaction. Ops apply on commit with an undo stack: if a
 * staged closure throws mid-commit, the already-applied ops are undone in
 * reverse and the transaction settles DISCARDED — commit is all-or-nothing,
 * never half-applied.
 */
export class MemoryDirectoryTx implements DirectoryTx {
  readonly directoryTx = 'identity-directory-tx' as const;
  private readonly ops: Array<{ apply: () => void; undo: () => void }> = [];
  private txState: 'open' | 'committed' | 'discarded' = 'open';

  constructor(private readonly onSettle: (tx: MemoryDirectoryTx) => void) {}

  get status(): 'open' | 'committed' | 'discarded' {
    return this.txState;
  }

  /** Register apply/undo closures; apply runs only if the transaction commits. */
  stage(apply: () => void, undo: () => void = () => {}): void {
    if (this.txState !== 'open') throw new Error('transaction already settled');
    this.ops.push({ apply, undo });
  }

  commit(): void {
    if (this.txState !== 'open') throw new Error('transaction already settled');
    const applied: Array<() => void> = [];
    try {
      for (const op of this.ops) {
        op.apply();
        applied.push(op.undo);
      }
    } catch (error) {
      for (const undo of applied.reverse()) undo();
      this.txState = 'discarded';
      this.onSettle(this);
      throw error;
    }
    this.txState = 'committed';
    this.onSettle(this);
  }

  discard(): void {
    if (this.txState !== 'open') throw new Error('transaction already settled');
    this.txState = 'discarded';
    this.onSettle(this);
  }
}

/**
 * Serialized in-memory transactor: `within` calls queue behind each other, so
 * the authority reads and staged writes of one governance transaction cannot
 * interleave with another's commit — the memory counterpart of the PG row
 * locks. `close()` discards in-flight and rejects queued work.
 */
export class MemoryIdentityTransactor implements IdentityTransactor {
  private readonly open = new Set<MemoryDirectoryTx>();
  private closedFlag = false;
  private tail: Promise<unknown> = Promise.resolve();

  get closed(): boolean {
    return this.closedFlag;
  }

  /** Test seam: discards in-flight transactions so they can never commit. */
  close(): void {
    this.closedFlag = true;
    for (const tx of this.open) tx.discard();
    this.open.clear();
  }

  within<T>(work: (tx: DirectoryTx) => Promise<T>): Promise<T> {
    const run = this.tail.then(() => this.runOne(work));
    // Keep the queue moving even when a transaction fails.
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async runOne<T>(work: (tx: DirectoryTx) => Promise<T>): Promise<T> {
    if (this.closed) throw new Error('transactor closed');
    const tx = new MemoryDirectoryTx((settled) => {
      this.open.delete(settled);
    });
    this.open.add(tx);
    let result: T;
    try {
      result = await work(tx);
    } catch (error) {
      tx.discard();
      throw error;
    }
    if (tx.status === 'discarded') {
      // close() discarded the transaction mid-flight; the staged work must
      // not silently appear committed.
      throw new Error('transactor closed during transaction');
    }
    tx.commit();
    return result;
  }
}

/**
 * In-memory audit sink; entries land only when their transaction commits.
 * The transaction handle is REQUIRED — same contract as the PG writer.
 */
export class InMemoryIdentityAuditLog implements IdentityAuditWriter {
  readonly entries: IdentityAuditEntry[] = [];
  private readonly evidenceEntries = new Map<string, IdentityAuditEntry>();

  async record(entry: IdentityAuditEntry, tx: DirectoryTx): Promise<IdentityGovernanceReceipt> {
    if (!(tx instanceof MemoryDirectoryTx)) {
      throw new Error('transaction handle required by InMemoryIdentityAuditLog');
    }
    entry = structuredClone(entry);
    const id = newEntityId();
    const receipt = identityGovernanceReceipt(id, entry);
    tx.stage(
      () => {
        this.entries.push(entry);
        this.evidenceEntries.set(id, entry);
      },
      () => {
        this.entries.pop();
        this.evidenceEntries.delete(id);
      }
    );
    return receipt;
  }

  readGovernanceEvidence(ref: AuthorizationBasisRef) {
    const entry = this.evidenceEntries.get(ref.id);
    return entry ? verifyIdentityGovernanceEvidence(ref, entry) : null;
  }
}

/**
 * Opt-in seed extension (round 22): additional permission definitions and
 * grants layered ON TOP of the frozen legacy matrix. The default
 * constructor stays legacy-only — tests/identity-roles.test.ts pins the 43
 * codes and the exact legacy grants against it — so resource authorization
 * (resource-permissions.ts) only enters a memory directory when a caller
 * passes `combinedPermissionDefinitions()`/`combinedRolePermissionGrants()`
 * explicitly, mirroring how the PG authority needs the 0050 seed applied.
 * Extension grants merge by union per role and never remove a legacy code.
 */
export interface DirectorySeedExtension {
  permissions?: readonly PermissionDefinition[];
  grants?: Readonly<Record<string, readonly string[]>>;
}

export class InMemoryRoleDirectoryStore implements RoleDirectoryStore {
  private readonly roles: RoleDirectoryEntry[];
  private readonly permissions: PermissionDirectoryEntry[];
  private readonly grants = new Map<string, string[]>();
  private readonly tenants = new Map<string, 'active' | 'suspended'>();
  private readonly tenantKinds = new Map<string, TenantKind>();
  private readonly tenantRoles = new Map<string, TenantRoleRow>();
  private readonly assignments: TenantRoleAssignmentRow[] = [];

  constructor(
    private readonly users: InMemoryIdentityStore,
    now: () => Date = () => new Date(),
    extension?: DirectorySeedExtension
  ) {
    const createdAt = now().toISOString();
    this.roles = ROLE_DEFINITIONS.map((definition) => ({
      id: definition.code,
      code: definition.code,
      name: definition.name,
      scope: definition.scope,
      createdAt
    }));
    const extraPermissions = (extension?.permissions ?? []).filter(
      (definition) => !PERMISSION_DEFINITIONS.some((legacy) => legacy.code === definition.code)
    );
    this.permissions = [...PERMISSION_DEFINITIONS, ...extraPermissions].map((definition) => ({
      id: ('id' in definition ? definition.id : undefined) ?? definition.code,
      code: definition.code,
      name: definition.name,
      createdAt
    }));
    for (const [role, codes] of Object.entries(ROLE_PERMISSION_GRANTS)) {
      this.grants.set(role, [...codes]);
    }
    for (const [role, codes] of Object.entries(extension?.grants ?? {})) {
      const existing = this.grants.get(role) ?? [];
      this.grants.set(role, [...new Set([...existing, ...codes])]);
    }
  }

  /** Register the tenant anchor (the PG authority is identity_tenants). */
  defineTenantStatus(tenantId: string, status: 'active' | 'suspended'): void {
    this.tenants.set(tenantId, status);
  }

  async listRoles(): Promise<RoleDirectoryEntry[]> {
    return [...this.roles].sort((a, b) => a.code.localeCompare(b.code)).map(cloneRole);
  }

  async listPermissions(): Promise<PermissionDirectoryEntry[]> {
    return [...this.permissions]
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((entry) => ({ ...entry }));
  }

  async getRolesByCodes(codes: readonly string[]): Promise<RoleDirectoryEntry[]> {
    if (codes.length === 0) return [];
    const wanted = new Set(codes);
    return this.roles
      .filter((role) => wanted.has(role.code))
      .sort((a, b) => a.code.localeCompare(b.code))
      .map(cloneRole);
  }

  async getPermissionByCode(code: string): Promise<PermissionDirectoryEntry | null> {
    const found = this.permissions.find((permission) => permission.code === code);
    return found ? { ...found } : null;
  }

  async effectiveAccess(
    tenantId: string,
    userId: string,
    tx?: DirectoryTx
  ): Promise<EffectiveAccess> {
    this.optionalOwnTx(tx);
    const known = new Set(this.roles.map((role) => role.code));
    const direct = this.users
      .getUserRoleCodes(userId)
      .filter((code) => known.has(code))
      .map((code) => code);
    // Fail-closed template merge: an assignment only contributes when the
    // tenant role is active in THIS tenant, the template is on the 0279
    // allowlist, AND the mapped catalog role is tenant-scoped. A corrupted
    // row (platform-role template, unknown code) grants nothing at read time.
    const templates = this.assignments
      .filter(
        (assignment) =>
          assignment.tenantId === tenantId &&
          assignment.userId === userId &&
          assignment.status === 'active' &&
          assignment.scope === 'tenant'
      )
      .map((assignment) => this.tenantRoles.get(assignment.roleId))
      .filter(
        (role): role is TenantRoleRow =>
          !!role && role.tenantId === tenantId && role.status === 'active'
      )
      .map((role) => role.permissionTemplate)
      .filter((template) => {
        if (template === 'none' || !isTenantRoleTemplate(template)) return false;
        const mapped = this.roles.find((role) => role.code === template);
        return mapped !== undefined && mapped.scope === 'tenant';
      });
    const roles = [...new Set([...direct, ...templates])].sort();
    const permissions = [...new Set(roles.flatMap((role) => this.grants.get(role) ?? []))].sort();
    return { roles, permissions };
  }

  async effectivePermissions(
    tenantId: string,
    userId: string,
    tx?: DirectoryTx
  ): Promise<string[]> {
    return (await this.effectiveAccess(tenantId, userId, tx)).permissions;
  }

  async getTenantStatus(tenantId: string): Promise<TenantStatusView> {
    const explicit = this.tenants.get(tenantId);
    if (explicit) return explicit;
    // Round 23 provisioning twin: an anchor the users store's create path
    // recorded (opt-in provisionTenantAnchors) reads as active — the memory
    // counterpart of the identity_tenants upsert inside the PG createUser
    // transaction. An explicitly registered status always wins (a suspended
    // tenant is never flipped back), '' is never anchored, and a default
    // store records nothing — the pinned unknown-tenant semantics hold.
    return this.users.hasTenantAnchor(tenantId) ? 'active' : null;
  }

  /** Explicit kind wins; otherwise the users store's anchor record (D7). */
  async getTenantKind(tenantId: string): Promise<TenantKind | null> {
    return this.tenantKinds.get(tenantId) ?? this.users.tenantKind(tenantId);
  }

  /** Explicit kind override for governance-guard tests (PG authority: 0073). */
  defineTenantKind(tenantId: string, kind: TenantKind): void {
    this.tenantKinds.set(tenantId, kind);
  }

  async lockGovernanceSubject(userId: string, tx: DirectoryTx): Promise<boolean> {
    this.optionalOwnTx(tx);
    // The serialized MemoryIdentityTransactor already provides the
    // mutual exclusion a row lock would; existence is still verified.
    const subject = await this.users.getUser(userId);
    return subject !== null;
  }

  async replaceUserRoles(input: {
    tenantId: string;
    userId: string;
    roleIds: readonly string[];
    tx: DirectoryTx;
  }): Promise<void> {
    const { tenantId, userId, roleIds } = input;
    const own = this.ownTx(input.tx);
    const target = await this.users.getUser(userId);
    if (!target || target.tenantId !== tenantId) throw new Error('User not found');
    const codes: string[] = [];
    for (const roleId of roleIds) {
      const role = this.roles.find((entry) => entry.id === roleId);
      if (!role) throw new Error('Unknown role id');
      codes.push(role.code);
    }
    const hadBindings = this.users.getUserRoleCodes(userId).length > 0;
    if (roleIds.length === 0 && !hadBindings) throw new Error('User not found');
    const previous = this.users.getUserRoleCodes(userId);
    own.stage(
      () => {
        this.users.applyUserRoleCodes(userId, codes);
      },
      () => {
        this.users.applyUserRoleCodes(userId, previous);
      }
    );
  }

  async defineTenantRole(input: TenantRoleDefinitionInput, tx: DirectoryTx): Promise<void> {
    const own = this.ownTx(tx);
    // Write-side validation: a tenant-owned role never carries a platform
    // template or an unknown code (legacy 0279 CHECK domain-side).
    if (input.tenantId === '') throw new Error('tenant id required for tenant roles');
    if (!isTenantRoleTemplate(input.permissionTemplate)) {
      throw new Error(`invalid permission template: ${input.permissionTemplate}`);
    }
    const previous = this.tenantRoles.get(input.id);
    own.stage(
      () => {
        this.tenantRoles.set(input.id, { ...input });
      },
      () => {
        if (previous) this.tenantRoles.set(input.id, { ...previous });
        else this.tenantRoles.delete(input.id);
      }
    );
  }

  async assignTenantRole(input: TenantRoleAssignmentInput, tx: DirectoryTx): Promise<void> {
    const own = this.ownTx(tx);
    if (input.tenantId === '') throw new Error('tenant id required for tenant role assignments');
    const previous = this.assignments.filter(
      (assignment) =>
        assignment.tenantId === input.tenantId &&
        assignment.userId === input.userId &&
        assignment.roleId === input.roleId
    );
    own.stage(
      () => {
        const remaining = this.assignments.filter(
          (assignment) =>
            !(
              assignment.tenantId === input.tenantId &&
              assignment.userId === input.userId &&
              assignment.roleId === input.roleId
            )
        );
        remaining.push({ ...input });
        this.assignments.length = 0;
        this.assignments.push(...remaining);
      },
      () => {
        const without = this.assignments.filter(
          (assignment) =>
            !(
              assignment.tenantId === input.tenantId &&
              assignment.userId === input.userId &&
              assignment.roleId === input.roleId
            )
        );
        this.assignments.length = 0;
        this.assignments.push(...without, ...previous);
      }
    );
  }

  /** Mutations must carry this store's own transaction handle. */
  private ownTx(tx: DirectoryTx): MemoryDirectoryTx {
    if (!(tx instanceof MemoryDirectoryTx)) {
      throw new Error('transaction handle required by InMemoryRoleDirectoryStore');
    }
    return tx;
  }

  /** Reads may omit the tx (committed view); a foreign handle is rejected. */
  private optionalOwnTx(tx: DirectoryTx | undefined): void {
    if (tx !== undefined && !(tx instanceof MemoryDirectoryTx)) {
      throw new Error('foreign transaction handle passed to InMemoryRoleDirectoryStore');
    }
  }
}

function cloneRole(role: RoleDirectoryEntry): RoleDirectoryEntry {
  return { ...role };
}
