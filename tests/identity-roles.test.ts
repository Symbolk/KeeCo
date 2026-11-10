import { describe, expect, it } from 'vitest';
import {
  InMemoryIdentityAuditLog,
  InMemoryIdentityStore,
  InMemoryRoleDirectoryStore,
  MemoryDirectoryTx,
  MemoryIdentityTransactor,
  PERMISSION_DEFINITIONS,
  ROLE_PERMISSION_GRANTS,
  canAssignRoles,
  canonicalRoleCode,
  canonicalRoleList,
  IdentityAuthorizationService,
  roleScope,
  validateRoleAssignment,
  type DirectoryTx,
  type IdentityAuditWriter
} from '@keeco/identity';

/**
 * P01b role/permission directory behavior, table-driven from the legacy
 * FINAL permission matrix. The tables below are the independent evidence —
 * the ordered replay of every legacy migration that ever touched
 * permissions (0002, 0014, 0082, 0096, 0134, 0138, 0143, 0154, 0159, 0184,
 * 0238, 0251) — so a drift in the seeded constant fails here. Memory stack
 * only: this file never branches to PostgreSQL (no config probe, no env).
 */

const FIXED_NOW = new Date('2026-09-19T00:00:00Z');
const TENANT = 'tenant-a';

/** All 43 surviving permission codes, sorted. */
const ALL_CODES = [
  'agent.manage',
  'agent.runtime.start',
  'agent.runtime.stop',
  'api.manage',
  'app-store.manage',
  'audit.view',
  'capability.policy.manage',
  'license.manage',
  'model.grant',
  'model.manage',
  'platform.audit.view',
  'platform.catalog.manage',
  'quota.manage',
  'sandbox.data.archive',
  'sandbox.data.purge',
  'sandbox.diagnose',
  'sandbox.fleet.operate',
  'sandbox.operate',
  'sandbox.read',
  'sandbox.repair',
  'sandbox.runtime.delete',
  'team.manage',
  'tenant.manage',
  'tenant.skill-imports.create',
  'tenant.skill-imports.markets.list',
  'tenant.skill-imports.preview',
  'tenant.skill-imports.search',
  'tenant.skill.assets.create',
  'tenant.skill.assets.get',
  'tenant.skill.create',
  'tenant.skill.delete',
  'tenant.skill.get',
  'tenant.skill.list',
  'tenant.skill.revisions.create',
  'tenant.skill.revisions.get',
  'tenant.skill.revisions.revocations.create',
  'usage.view_all',
  'usage.view_self',
  'user.create',
  'user.delete',
  'user.suspend',
  'websearch.manage',
  'workflow.author',
  'workspace.access',
  'workspace.content.manage'
];

const minus = (codes: readonly string[], drop: readonly string[]): string[] =>
  codes.filter((code) => !drop.includes(code));

/**
 * The role→permission matrix, per role sorted. Legacy replay history: 0002
 * granted the whole seed; 0014 split license_admin; 0082 made
 * platform.catalog.manage system_admin-only; 0096 added websearch.manage;
 * 0134 added the sandbox family; 0138 tightened tenant_admin's sandbox set;
 * 0143/0159 re-shaped the agent family; 0154 deleted agent_package.*; 0184
 * deleted instance.*; 0238 granted workflow.author to member only; 0251 added
 * tenant.skill.*.
 *
 * 0052 DIVERGENCE (design D2, docs/plans/2026-09-20-identity-rbac-target-design.md):
 * the matrix stops being a pure replay and becomes product semantics —
 * widening-only: member gains workspace.access; system_admin and tenant_admin
 * gain workflow.author; every L1 role gains the member-baseline codes it
 * lacked; model_admin gains workspace.content.manage.
 */
const LEGACY_FINAL_MATRIX: Readonly<Record<string, readonly string[]>> = {
  // 0052: system_admin now holds the full catalog — 0238's member-only
  // workflow.author exclusion is corrected (widening).
  system_admin: ALL_CODES,
  // 0014: the license administration slice.
  license_admin: ['audit.view', 'license.manage', 'tenant.manage'],
  platform_operator: [
    'agent.runtime.start',
    'agent.runtime.stop',
    'audit.view',
    'tenant.manage',
    'workspace.access'
  ],
  platform_auditor: ['audit.view', 'platform.audit.view'],
  // Never tenant.manage (the platform workspace lifecycle), never platform.*
  // codes, never sandbox.data.purge (0138 high-privilege). 0052: gains
  // workflow.author (D1 derivation: tenant_admin ⊇ member baseline).
  tenant_admin: minus(ALL_CODES, [
    'license.manage',
    'platform.audit.view',
    'platform.catalog.manage',
    'sandbox.data.purge',
    'tenant.manage'
  ]),
  // 0052: each L1 role also holds the member baseline (a scoped admin is a
  // member first).
  api_admin: [
    'api.manage',
    'usage.view_all',
    'usage.view_self',
    'workflow.author',
    'workspace.access'
  ],
  model_admin: [
    'model.grant',
    'model.manage',
    'usage.view_all',
    'usage.view_self',
    'workflow.author',
    'workspace.access',
    'workspace.content.manage'
  ],
  usage_admin: [
    'quota.manage',
    'usage.view_all',
    'usage.view_self',
    'websearch.manage',
    'workflow.author',
    'workspace.access'
  ],
  team_owner: [
    'team.manage',
    'usage.view_all',
    'usage.view_self',
    'workflow.author',
    'workspace.access'
  ],
  member: ['usage.view_self', 'workflow.author', 'workspace.access']
};

interface Stack {
  users: InMemoryIdentityStore;
  directory: InMemoryRoleDirectoryStore;
  transactor: MemoryIdentityTransactor;
  audit: InMemoryIdentityAuditLog;
  service: IdentityAuthorizationService;
  seedUser(id: string, roles: readonly string[], tenantId?: string): Promise<string>;
}

function makeStack(): Stack {
  const users = new InMemoryIdentityStore();
  const directory = new InMemoryRoleDirectoryStore(users, () => FIXED_NOW);
  const transactor = new MemoryIdentityTransactor();
  const audit = new InMemoryIdentityAuditLog();
  const service = new IdentityAuthorizationService({
    users,
    directory,
    transactor,
    audit,
    now: () => FIXED_NOW
  });
  return {
    users,
    directory,
    transactor,
    audit,
    service,
    async seedUser(id, roles, tenantId = TENANT) {
      directory.defineTenantStatus(tenantId, 'active');
      await users.createUser({
        id,
        tenantId,
        email: `${id}@example.com`,
        displayName: id,
        roles: [...roles],
        passwordHash: 'test-hash'
      });
      return id;
    }
  };
}

const actorOf = (userId: string, tenantId = TENANT) => ({ userId, tenantId });

describe('legacy final permission matrix (table-driven)', () => {
  const table = Object.entries(LEGACY_FINAL_MATRIX);

  it('the seeded grant constant is exactly the replayed legacy matrix', () => {
    expect(Object.keys(ROLE_PERMISSION_GRANTS).sort()).toEqual(table.map(([role]) => role).sort());
    for (const [role, codes] of table) {
      expect([...(ROLE_PERMISSION_GRANTS[role] ?? [])].sort()).toEqual([...codes].sort());
    }
  });

  it('every seeded permission code survives and is granted to someone', () => {
    expect(PERMISSION_DEFINITIONS.map((definition) => definition.code).sort()).toEqual(ALL_CODES);
    const granted = new Set(table.flatMap(([, codes]) => codes));
    expect([...granted].sort()).toEqual(ALL_CODES);
  });

  for (const [role, grantedCodes] of table) {
    it(`role ${role}: effective permissions are exactly the legacy set`, async () => {
      const stack = makeStack();
      await stack.seedUser(`u-${role}`, [role]);
      const access = await stack.service.effectiveFor(`u-${role}`, {
        kind: 'tenant',
        tenantId: TENANT
      });
      expect(access.roles).toEqual([role]);
      expect(access.permissions).toEqual([...grantedCodes]);
    });

    it(`role ${role}: every permission outside the legacy set is denied`, async () => {
      const stack = makeStack();
      await stack.seedUser(`u-${role}`, [role]);
      for (const code of ALL_CODES) {
        const decision = await stack.service.authorize({
          subjectId: `u-${role}`,
          scope: { kind: 'tenant', tenantId: TENANT },
          permission: code
        });
        if (grantedCodes.includes(code)) {
          expect(decision, `${role} should hold ${code}`).toEqual({
            allowed: true,
            reason: 'allow'
          });
        } else {
          expect(decision, `${role} must not hold ${code}`).toEqual({
            allowed: false,
            reason: 'not_granted'
          });
        }
      }
    });
  }

  it('the three catalog administrators differ exactly as 0082 requires', async () => {
    const stack = makeStack();
    await stack.seedUser('u-system', ['system_admin']);
    await stack.seedUser('u-tenant', ['tenant_admin']);
    await stack.seedUser('u-model', ['model_admin']);
    const decisions = await Promise.all(
      (['u-system', 'u-tenant', 'u-model'] as const).map((subjectId) =>
        stack.service.authorize({
          subjectId,
          scope: { kind: 'tenant', tenantId: TENANT },
          permission: 'platform.catalog.manage'
        })
      )
    );
    // 0082: shared-catalog mutation is system_admin-only. tenant_admin and
    // model_admin never receive it, despite both being "catalog admins".
    expect(decisions.map((decision) => decision.allowed)).toEqual([true, false, false]);
  });

  it('system_admin holds workflow.author since 0052 (0238 member-only corrected, widening)', async () => {
    const stack = makeStack();
    await stack.seedUser('u-system', ['system_admin']);
    await stack.seedUser('u-member', ['member']);
    for (const subjectId of ['u-system', 'u-member']) {
      const decision = await stack.service.authorize({
        subjectId,
        scope: { kind: 'tenant', tenantId: TENANT },
        permission: 'workflow.author'
      });
      expect(decision.allowed).toBe(true);
    }
  });

  it('union of roles unions their grants (legacy multi-role users)', async () => {
    const stack = makeStack();
    await stack.seedUser('u-both', ['usage_admin', 'model_admin']);
    const access = await stack.service.effectiveFor('u-both', {
      kind: 'tenant',
      tenantId: TENANT
    });
    expect(access.roles).toEqual(['model_admin', 'usage_admin']);
    expect(access.permissions).toEqual([
      'model.grant',
      'model.manage',
      'quota.manage',
      'usage.view_all',
      'usage.view_self',
      'websearch.manage',
      'workflow.author',
      'workspace.access',
      'workspace.content.manage'
    ]);
  });
});

describe('role classification and assignment rules (legacy domain)', () => {
  it('classifies the four platform roles and six tenant roles', () => {
    expect(roleScope('system_admin')).toBe('platform');
    expect(roleScope('license_admin')).toBe('platform');
    expect(roleScope('platform_operator')).toBe('platform');
    expect(roleScope('platform_auditor')).toBe('platform');
    for (const role of [
      'tenant_admin',
      'api_admin',
      'model_admin',
      'usage_admin',
      'team_owner',
      'member'
    ]) {
      expect(roleScope(role)).toBe('tenant');
    }
    expect(roleScope('nope')).toBeNull();
  });

  it("canonicalizes the legacy 'employee' alias onto member", () => {
    expect(canonicalRoleCode('employee')).toBe('member');
    expect(canonicalRoleCode('member')).toBe('member');
    expect(canonicalRoleCode('system_admin')).toBe('system_admin');
    expect(canonicalRoleList(['employee', 'member', 'tenant_admin'])).toEqual([
      'member',
      'tenant_admin'
    ]);
  });

  it('system_admin may assign any non-empty known set', () => {
    expect(validateRoleAssignment(['system_admin'], ['member'])).toBe(true);
    expect(validateRoleAssignment(['system_admin'], ['system_admin', 'tenant_admin'])).toBe(true);
    expect(validateRoleAssignment(['system_admin'], [])).toBe(false);
    // The employee alias is a known code for validation purposes.
    expect(validateRoleAssignment(['system_admin'], ['employee', 'member'])).toBe(true);
    expect(validateRoleAssignment(['system_admin'], ['wizard'])).toBe(false);
  });

  it('tenant_admin may only assign tenant-scoped roles, never platform ones', () => {
    expect(validateRoleAssignment(['tenant_admin'], ['member', 'team_owner'])).toBe(true);
    expect(validateRoleAssignment(['tenant_admin'], ['model_admin'])).toBe(true);
    expect(canAssignRoles(['tenant_admin'], ['employee'])).toBe(true);
    expect(validateRoleAssignment(['tenant_admin'], ['system_admin'])).toBe(false);
    expect(validateRoleAssignment(['tenant_admin'], ['platform_auditor'])).toBe(false);
    expect(validateRoleAssignment(['tenant_admin'], [])).toBe(false);
  });

  it('every other role assigns nothing', () => {
    for (const role of [
      'api_admin',
      'model_admin',
      'usage_admin',
      'team_owner',
      'member',
      'license_admin',
      'platform_operator',
      'platform_auditor'
    ]) {
      expect(validateRoleAssignment([role], ['member']), role).toBe(false);
    }
  });
});

describe('role replacement governance (legacy AssignRoles port)', () => {
  it('freezes the exact role command before waiting for the original transaction', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    const command = {
      actor: actorOf('admin'),
      tenantId: TENANT,
      userId: 'alice',
      roles: ['model_admin']
    };
    const pending = stack.service.replaceUserRoles(command);
    command.roles[0] = 'api_admin';
    await pending;
    expect((await stack.directory.effectiveAccess(TENANT, 'alice')).roles).toEqual(['model_admin']);
    expect(stack.audit.entries[0]?.payload.roles).toEqual(['model_admin']);
  });

  it('refuses role grants when the independent account is no longer active', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    // This identity logic test has no model; the account authority reports revocation.
    stack.users.isAccountSubjectActive = async () => false;
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['model_admin']
      })
    ).rejects.toMatchObject({ code: 'subject_inactive' });
    expect((await stack.directory.effectiveAccess(TENANT, 'alice')).roles).toEqual(['member']);
    expect(stack.audit.entries).toHaveLength(0);
  });

  it('rolls back the original grant and audit when account authority is lost during audit persistence', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    let active = true;
    stack.users.isAccountSubjectActive = async () => active;
    const service = new IdentityAuthorizationService({
      users: stack.users,
      directory: stack.directory,
      transactor: stack.transactor,
      audit: {
        record: async (entry, tx) => {
          await stack.audit.record(entry, tx);
          active = false;
        }
      }
    });
    await expect(
      service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['model_admin']
      })
    ).rejects.toMatchObject({ code: 'subject_inactive' });
    expect((await stack.directory.effectiveAccess(TENANT, 'alice')).roles).toEqual(['member']);
    expect(stack.audit.entries).toHaveLength(0);
  });

  it('replaces bindings and projection in one step with a persistent audit record', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    await stack.service.replaceUserRoles({
      actor: actorOf('admin'),
      tenantId: TENANT,
      userId: 'alice',
      roles: ['api_admin', 'member']
    });
    // Bindings changed...
    const access = await stack.service.effectiveFor('alice', {
      kind: 'tenant',
      tenantId: TENANT
    });
    expect(access.roles).toEqual(['api_admin', 'member']);
    // ...and the UserRecord.roles compatibility projection changed too.
    const record = await stack.users.getUser('alice');
    expect(record?.roles).toEqual(['api_admin', 'member']);
    // Same-transaction audit with the legacy action and payload shape.
    expect(stack.audit.entries).toEqual([
      {
        tenantId: TENANT,
        actorUserId: 'admin',
        action: 'identity.roles.replace',
        resourceType: 'user',
        resourceId: 'alice',
        payload: {
          roles: ['api_admin', 'member'],
          governance: {
            schemaVersion: 1,
            policyVersion: 'identity-role-governance-v1',
            actorRoles: ['tenant_admin'],
            requiredPermission: null
          },
          resolvedRoles: [
            { id: 'api_admin', code: 'api_admin', scope: 'tenant' },
            { id: 'member', code: 'member', scope: 'tenant' }
          ]
        },
        at: FIXED_NOW.toISOString()
      }
    ]);
  });

  it('revocation is real: stripping a role removes its grants on the next read', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('bob', ['model_admin']);
    const before = await stack.service.authorize({
      subjectId: 'bob',
      scope: { kind: 'tenant', tenantId: TENANT },
      permission: 'model.manage'
    });
    expect(before.allowed).toBe(true);
    await stack.service.replaceUserRoles({
      actor: actorOf('admin'),
      tenantId: TENANT,
      userId: 'bob',
      roles: ['member']
    });
    const after = await stack.service.authorize({
      subjectId: 'bob',
      scope: { kind: 'tenant', tenantId: TENANT },
      permission: 'model.manage'
    });
    expect(after).toEqual({ allowed: false, reason: 'not_granted' });
    expect((await stack.users.getUser('bob'))?.roles).toEqual(['member']);
  });

  it('rejects escalation, empty sets, self-assignment and cross-tenant administration', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('matt', ['member']);
    await stack.seedUser('b-user', ['member'], 'tenant-b');
    const expectForbidden = async (promise: Promise<unknown>) => {
      await expect(promise).rejects.toMatchObject({
        name: 'RoleAdministrationError',
        kind: 'forbidden'
      });
    };
    // tenant_admin cannot hand out platform roles.
    await expectForbidden(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'matt',
        roles: ['system_admin']
      })
    );
    // Empty sets are rejected like the legacy ErrRoleEscalation.
    await expectForbidden(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'matt',
        roles: []
      })
    );
    // Nobody may assign their own roles.
    await expectForbidden(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'admin',
        roles: ['member']
      })
    );
    // Cross-tenant administration is rejected before any lookup.
    await expectForbidden(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: 'tenant-b',
        userId: 'b-user',
        roles: ['member']
      })
    );
    // member cannot administer anyone.
    await expectForbidden(
      stack.service.replaceUserRoles({
        actor: actorOf('matt'),
        tenantId: TENANT,
        userId: 'admin',
        roles: ['member']
      })
    );
    // Nothing changed for any target and nothing was audited.
    expect((await stack.users.getUser('matt'))?.roles).toEqual(['member']);
    expect((await stack.users.getUser('admin'))?.roles).toEqual(['tenant_admin']);
    expect(stack.audit.entries).toEqual([]);
  });

  it('system_admin assigns platform roles within its own tenant', async () => {
    const stack = makeStack();
    await stack.seedUser('root', ['system_admin']);
    await stack.seedUser('nina', ['member']);
    await stack.service.replaceUserRoles({
      actor: actorOf('root'),
      tenantId: TENANT,
      userId: 'nina',
      roles: ['platform_auditor']
    });
    const access = await stack.service.effectiveFor('nina', {
      kind: 'tenant',
      tenantId: TENANT
    });
    expect(access.roles).toEqual(['platform_auditor']);
    expect(access.permissions).toEqual(['audit.view', 'platform.audit.view']);
  });

  it('unknown targets and unknown codes keep the legacy error kinds', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    await stack.seedUser('b-user', ['member'], 'tenant-b');
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'ghost',
        roles: ['member']
      })
    ).rejects.toMatchObject({ kind: 'not_found', code: 'user_not_found' });
    // Cross-tenant target: not visible inside the actor's tenant.
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'b-user',
        roles: ['member']
      })
    ).rejects.toMatchObject({ kind: 'not_found', code: 'user_not_found' });
    // The strict path does not canonicalize: 'employee' passes validation
    // (the alias classifies as tenant-scoped) but fails the catalog lookup
    // exactly like the legacy GetByCodes length check.
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['employee']
      })
    ).rejects.toMatchObject({ kind: 'invalid', code: 'invalid_roles' });
    // Unknown codes fail validation FIRST (legacy order: ValidateRoleAssignment
    // before GetByCodes), so 'wizard' is forbidden, not invalid_roles.
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['member', 'wizard']
      })
    ).rejects.toMatchObject({ kind: 'forbidden', code: 'role_escalation' });
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['member']);
    expect(stack.audit.entries).toEqual([]);
  });

  it('an audit failure rolls the replacement back completely', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    const failingAudit: IdentityAuditWriter = {
      record: async () => {
        throw new Error('audit sink down');
      }
    };
    const strictService = new IdentityAuthorizationService({
      users: stack.users,
      directory: stack.directory,
      transactor: stack.transactor,
      audit: failingAudit,
      now: () => FIXED_NOW
    });
    await expect(
      strictService.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['api_admin']
      })
    ).rejects.toThrow('audit sink down');
    // Neither the bindings nor the projection moved, and no audit landed.
    const access = await stack.directory.effectiveAccess(TENANT, 'alice');
    expect(access.roles).toEqual(['member']);
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['member']);
    expect(stack.audit.entries).toEqual([]);
  });

  it('concurrent replacements stay atomic: the final state is exactly one request', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    await Promise.all([
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['api_admin']
      }),
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['model_admin']
      })
    ]);
    const record = await stack.users.getUser('alice');
    // One transaction's full set won — never a blend of both.
    expect(record?.roles).toHaveLength(1);
    expect(['api_admin', 'model_admin']).toContain(record?.roles[0]);
    const access = await stack.directory.effectiveAccess(TENANT, 'alice');
    expect(access.roles).toEqual(record?.roles);
    // Each committed replacement carries its own audit record.
    expect(stack.audit.entries).toHaveLength(2);
    const auditedSets = stack.audit.entries.map(
      (entry) => (entry.payload as { roles: string[] }).roles
    );
    expect(auditedSets).toContainEqual(['api_admin']);
    expect(auditedSets).toContainEqual(['model_admin']);
  });

  it('role.read gates catalog reads and per-user effective reads', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('matt', ['member']);
    const roles = await stack.service.listRoleCatalog(actorOf('admin'));
    expect(roles.map((role) => role.code)).toContain('member');
    // D3 presentation layering (2026-09-22): the catalog VIEW for tenant
    // actors hides the 12 infrastructure codes (sandbox.* / agent.runtime.* /
    // platform.*); judgment is unchanged — the admin still HOLDS them.
    expect(await stack.service.listPermissionCatalog(actorOf('admin'))).toHaveLength(33);
    // Legacy RoleCatalogService.Effective requires role.read — a code that is
    // NOT part of the final DB matrix, so no role earns it: like the legacy
    // runtime, effectiveForUser denies even tenant_admin.
    await expect(stack.service.effectiveForUser(actorOf('admin'), 'matt')).rejects.toMatchObject({
      kind: 'forbidden',
      code: 'forbidden'
    });
    // 0052: member now holds workspace.access, which opens the catalog read
    // (the legacy RoleCatalog gate); role.read is still unearnable, so
    // effectiveForUser keeps denying.
    expect(await stack.service.listRoleCatalog(actorOf('matt'))).toHaveLength(10);
    await expect(stack.service.effectiveForUser(actorOf('matt'), 'admin')).rejects.toMatchObject({
      kind: 'forbidden'
    });
  });

  it('workspace.access also opens the catalog (legacy RoleCatalog gate)', async () => {
    const stack = makeStack();
    await stack.seedUser('dana', ['team_owner']);
    const roles = await stack.service.listRoleCatalog(actorOf('dana'));
    expect(roles).toHaveLength(10);
  });
});

describe('tenant custom roles (legacy 0279 templates)', () => {
  it('merges an active tenant-scope template onto direct bindings', async () => {
    const stack = makeStack();
    await stack.seedUser('dana', ['member']);
    await stack.transactor.within((tx) =>
      stack.directory.defineTenantRole(
        {
          id: 'tr-model',
          tenantId: TENANT,
          name: 'Model Power',
          permissionTemplate: 'model_admin',
          status: 'active'
        },
        tx
      )
    );
    await stack.transactor.within((tx) =>
      stack.directory.assignTenantRole(
        {
          tenantId: TENANT,
          userId: 'dana',
          roleId: 'tr-model',
          scope: 'tenant',
          status: 'active'
        },
        tx
      )
    );
    const access = await stack.service.effectiveFor('dana', {
      kind: 'tenant',
      tenantId: TENANT
    });
    expect(access.roles).toEqual(['member', 'model_admin']);
    expect(access.permissions).toEqual([
      'model.grant',
      'model.manage',
      'usage.view_all',
      'usage.view_self',
      'workflow.author',
      'workspace.access',
      'workspace.content.manage'
    ]);
    // The template really authorizes through the mapped grants.
    const decision = await stack.service.authorize({
      subjectId: 'dana',
      scope: { kind: 'tenant', tenantId: TENANT },
      permission: 'model.manage'
    });
    expect(decision).toEqual({ allowed: true, reason: 'allow' });
  });

  it("template 'none' grants nothing", async () => {
    const stack = makeStack();
    await stack.seedUser('evan', ['member']);
    await stack.transactor.within((tx) =>
      stack.directory.defineTenantRole(
        {
          id: 'tr-none',
          tenantId: TENANT,
          name: 'No Power',
          permissionTemplate: 'none',
          status: 'active'
        },
        tx
      )
    );
    await stack.transactor.within((tx) =>
      stack.directory.assignTenantRole(
        {
          tenantId: TENANT,
          userId: 'evan',
          roleId: 'tr-none',
          scope: 'tenant',
          status: 'active'
        },
        tx
      )
    );
    const access = await stack.service.effectiveFor('evan', {
      kind: 'tenant',
      tenantId: TENANT
    });
    expect(access.roles).toEqual(['member']);
    expect(access.permissions).toEqual(['usage.view_self', 'workflow.author', 'workspace.access']);
  });

  it('deactivating the role, the assignment, or narrowing the scope revokes the merge', async () => {
    const stack = makeStack();
    await stack.seedUser('fred', ['member']);
    const define = (status: 'active' | 'inactive') =>
      stack.transactor.within((tx) =>
        stack.directory.defineTenantRole(
          {
            id: 'tr-api',
            tenantId: TENANT,
            name: 'API Power',
            permissionTemplate: 'api_admin',
            status
          },
          tx
        )
      );
    const assign = (status: 'active' | 'inactive', scope: 'tenant' | 'team' = 'tenant') =>
      stack.transactor.within((tx) =>
        stack.directory.assignTenantRole(
          {
            tenantId: TENANT,
            userId: 'fred',
            roleId: 'tr-api',
            scope,
            status
          },
          tx
        )
      );
    await define('active');
    await assign('active');
    expect((await stack.directory.effectiveAccess(TENANT, 'fred')).roles).toEqual([
      'api_admin',
      'member'
    ]);
    // Assignment disabled → revoked.
    await assign('inactive');
    expect((await stack.directory.effectiveAccess(TENANT, 'fred')).roles).toEqual(['member']);
    // Role deactivated → revoked even with an active assignment.
    await assign('active');
    await define('inactive');
    expect((await stack.directory.effectiveAccess(TENANT, 'fred')).roles).toEqual(['member']);
    // Team-scope assignments never merge into tenant permissions.
    await define('active');
    await assign('active', 'team');
    expect((await stack.directory.effectiveAccess(TENANT, 'fred')).roles).toEqual(['member']);
  });

  it('custom roles are tenant-isolated: another tenant sees nothing', async () => {
    const stack = makeStack();
    await stack.seedUser('dana', ['member']);
    await stack.transactor.within((tx) =>
      stack.directory.defineTenantRole(
        {
          id: 'tr-tenant-a',
          tenantId: TENANT,
          name: 'Tenant A Power',
          permissionTemplate: 'usage_admin',
          status: 'active'
        },
        tx
      )
    );
    await stack.transactor.within((tx) =>
      stack.directory.assignTenantRole(
        {
          tenantId: TENANT,
          userId: 'dana',
          roleId: 'tr-tenant-a',
          scope: 'tenant',
          status: 'active'
        },
        tx
      )
    );
    // The same user resolved under tenant-b gets no template merge.
    expect((await stack.directory.effectiveAccess('tenant-b', 'dana')).roles).toEqual(['member']);
  });
});

describe('tenant status gates the whole directory', () => {
  it('a suspended tenant denies every permission for every member', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    stack.directory.defineTenantStatus(TENANT, 'suspended');
    const decision = await stack.service.authorize({
      subjectId: 'admin',
      scope: { kind: 'tenant', tenantId: TENANT },
      permission: 'workspace.access'
    });
    expect(decision).toEqual({ allowed: false, reason: 'tenant_suspended' });
    // Platform-scope checks also see the suspension (tenant-bound subjects).
    const platformDecision = await stack.service.authorize({
      subjectId: 'admin',
      scope: { kind: 'platform' },
      permission: 'tenant.manage'
    });
    expect(platformDecision).toEqual({ allowed: false, reason: 'tenant_suspended' });
  });

  it('a tenant without a registered status row is unknown, never assumed active', async () => {
    const stack = makeStack();
    await stack.users.createUser({
      id: 'orphan',
      tenantId: 'tenant-z',
      email: 'orphan@example.com',
      displayName: 'orphan',
      roles: ['system_admin'],
      passwordHash: 'test-hash'
    });
    const decision = await stack.service.authorize({
      subjectId: 'orphan',
      scope: { kind: 'tenant', tenantId: 'tenant-z' },
      permission: 'tenant.manage'
    });
    expect(decision).toEqual({ allowed: false, reason: 'unknown_tenant' });
  });
});

describe('memory transactor semantics', () => {
  it('commits staged work on success and discards it on failure', async () => {
    const stack = makeStack();
    await stack.seedUser('alice', ['member']);
    await stack.transactor.within(async (tx: DirectoryTx) => {
      await stack.directory.replaceUserRoles({
        tenantId: TENANT,
        userId: 'alice',
        roleIds: ['api_admin'],
        tx
      });
    });
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['api_admin']);
    await expect(
      stack.transactor.within(async (tx) => {
        await stack.directory.replaceUserRoles({
          tenantId: TENANT,
          userId: 'alice',
          roleIds: ['member'],
          tx
        });
        throw new Error('mid-transaction failure');
      })
    ).rejects.toThrow('mid-transaction failure');
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['api_admin']);
  });

  it('close() discards in-flight staged transactions before they commit', async () => {
    const stack = makeStack();
    await stack.seedUser('alice', ['member']);
    await expect(
      stack.transactor.within(async (tx) => {
        await stack.directory.replaceUserRoles({
          tenantId: TENANT,
          userId: 'alice',
          roleIds: ['api_admin'],
          tx
        });
        stack.transactor.close();
      })
    ).rejects.toThrow('transactor closed during transaction');
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['member']);
  });

  it('the repository empty-set guard: clearing requires existing bindings', async () => {
    const stack = makeStack();
    await stack.seedUser('alice', ['member']);
    await stack.seedUser('newbie', []);
    // Clearing existing bindings is a real change.
    await stack.transactor.within((tx) =>
      stack.directory.replaceUserRoles({ tenantId: TENANT, userId: 'alice', roleIds: [], tx })
    );
    expect((await stack.users.getUser('alice'))?.roles).toEqual([]);
    // An empty set on a user who never had bindings is the legacy no-op
    // guard's not-found.
    await expect(
      stack.transactor.within((tx) =>
        stack.directory.replaceUserRoles({ tenantId: TENANT, userId: 'newbie', roleIds: [], tx })
      )
    ).rejects.toThrow('User not found');
  });

  it('the repository rejects unknown role ids and foreign-tenant users', async () => {
    const stack = makeStack();
    await stack.seedUser('alice', ['member']);
    await expect(
      stack.transactor.within((tx) =>
        stack.directory.replaceUserRoles({
          tenantId: TENANT,
          userId: 'alice',
          roleIds: ['wizard'],
          tx
        })
      )
    ).rejects.toThrow('Unknown role id');
    await expect(
      stack.transactor.within((tx) =>
        stack.directory.replaceUserRoles({
          tenantId: 'tenant-b',
          userId: 'alice',
          roleIds: ['member'],
          tx
        })
      )
    ).rejects.toThrow('User not found');
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['member']);
  });
});

describe('review round R1: governance authority boundaries at the write edge', () => {
  it('a suspended actor cannot replace roles and nothing is audited (probe 1)', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('matt', ['member']);
    await stack.users.setUserStatus('admin', 'suspended', FIXED_NOW.toISOString());
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'matt',
        roles: ['model_admin']
      })
    ).rejects.toMatchObject({ kind: 'forbidden', code: 'subject_inactive' });
    expect((await stack.users.getUser('matt'))?.roles).toEqual(['member']);
    expect(stack.audit.entries).toEqual([]);
  });

  it('an archived actor is likewise inactive', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('matt', ['member']);
    await stack.users.setUserStatus('admin', 'archived', FIXED_NOW.toISOString());
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'matt',
        roles: ['member']
      })
    ).rejects.toMatchObject({ kind: 'forbidden', code: 'subject_inactive' });
  });

  it('a suspended tenant blocks role replacement entirely (probe 4)', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    stack.directory.defineTenantStatus(TENANT, 'suspended');
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['api_admin']
      })
    ).rejects.toMatchObject({ kind: 'forbidden', code: 'tenant_suspended' });
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['member']);
    expect(stack.audit.entries).toEqual([]);
  });

  it('an actor whose tenant has no status row is rejected, never assumed active', async () => {
    const stack = makeStack();
    stack.directory.defineTenantStatus(TENANT, 'active');
    await stack.users.createUser({
      id: 'orphan-admin',
      tenantId: 'tenant-x',
      email: 'orphan-admin@example.com',
      displayName: 'orphan-admin',
      roles: ['tenant_admin'],
      passwordHash: 'test-hash'
    });
    await stack.users.createUser({
      id: 'target',
      tenantId: 'tenant-x',
      email: 'target@example.com',
      displayName: 'target',
      roles: ['member'],
      passwordHash: 'test-hash'
    });
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('orphan-admin', 'tenant-x'),
        tenantId: 'tenant-x',
        userId: 'target',
        roles: ['member']
      })
    ).rejects.toMatchObject({ kind: 'forbidden', code: 'unknown_tenant' });
    expect(stack.audit.entries).toEqual([]);
  });

  it('an actor claiming a tenant it is not anchored to is rejected', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('b-user', ['member'], 'tenant-b');
    stack.directory.defineTenantStatus('tenant-b', 'active');
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('admin', 'tenant-b'),
        tenantId: 'tenant-b',
        userId: 'b-user',
        roles: ['member']
      })
    ).rejects.toMatchObject({ kind: 'forbidden', code: 'scope_mismatch' });
    expect((await stack.users.getUser('b-user'))?.roles).toEqual(['member']);
  });

  it('a vanished actor id is unauthenticated, never a silent pass', async () => {
    const stack = makeStack();
    await stack.seedUser('alice', ['member']);
    await expect(
      stack.service.replaceUserRoles({
        actor: actorOf('ghost'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['member']
      })
    ).rejects.toMatchObject({ kind: 'unauthenticated', code: 'unauthenticated' });
    expect(stack.audit.entries).toEqual([]);
  });

  it('tenant-role permissions never answer platform-scope queries (probe 3)', async () => {
    const stack = makeStack();
    await stack.seedUser('mig', ['model_admin']);
    expect(
      await stack.service.authorize({
        subjectId: 'mig',
        scope: { kind: 'tenant', tenantId: TENANT },
        permission: 'model.manage'
      })
    ).toEqual({ allowed: true, reason: 'allow' });
    expect(
      await stack.service.authorize({
        subjectId: 'mig',
        scope: { kind: 'platform' },
        permission: 'model.manage'
      })
    ).toEqual({ allowed: false, reason: 'scope_mismatch' });
  });
});

describe('review round R2: tenant templates cannot smuggle platform authority', () => {
  it('defining a tenant role with a platform or unknown template is rejected', async () => {
    const stack = makeStack();
    await stack.seedUser('dana', ['member']);
    for (const template of [
      'system_admin',
      'platform_operator',
      'license_admin',
      'platform_auditor',
      'wizard',
      ''
    ]) {
      await expect(
        stack.transactor.within((tx) =>
          stack.directory.defineTenantRole(
            {
              id: 'tr-bad',
              tenantId: TENANT,
              name: 'Bad Power',
              permissionTemplate: template,
              status: 'active'
            },
            tx
          )
        )
      ).rejects.toThrow(/template/);
    }
    expect((await stack.directory.effectiveAccess(TENANT, 'dana')).roles).toEqual(['member']);
  });

  it('even the widest tenant template never reaches platform-only permissions', async () => {
    const stack = makeStack();
    await stack.seedUser('nina', ['member']);
    await stack.transactor.within((tx) =>
      stack.directory.defineTenantRole(
        {
          id: 'tr-max',
          tenantId: TENANT,
          name: 'Max Power',
          permissionTemplate: 'tenant_admin',
          status: 'active'
        },
        tx
      )
    );
    await stack.transactor.within((tx) =>
      stack.directory.assignTenantRole(
        { tenantId: TENANT, userId: 'nina', roleId: 'tr-max', scope: 'tenant', status: 'active' },
        tx
      )
    );
    const access = await stack.service.effectiveFor('nina', { kind: 'tenant', tenantId: TENANT });
    expect(access.roles).toEqual(['member', 'tenant_admin']);
    for (const code of ['platform.catalog.manage', 'tenant.manage', 'platform.audit.view']) {
      const decision = await stack.service.authorize({
        subjectId: 'nina',
        scope: { kind: 'tenant', tenantId: TENANT },
        permission: code
      });
      expect(decision).toEqual({ allowed: false, reason: 'not_granted' });
    }
  });
});

describe('review round R6: transaction and concurrency guarantees', () => {
  it('a closure that fails at COMMIT time rolls the whole transaction back', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    const commitTimeFailure: IdentityAuditWriter = {
      record: (entry, tx) => {
        // Stages fine; the failure fires when the transaction applies.
        if (!(tx instanceof MemoryDirectoryTx)) {
          return Promise.reject(new Error('transaction handle required'));
        }
        tx.stage(() => {
          throw new Error('commit-time audit failure');
        });
        return Promise.resolve();
      }
    };
    const strictService = new IdentityAuthorizationService({
      users: stack.users,
      directory: stack.directory,
      transactor: stack.transactor,
      audit: commitTimeFailure,
      now: () => FIXED_NOW
    });
    await expect(
      strictService.replaceUserRoles({
        actor: actorOf('admin'),
        tenantId: TENANT,
        userId: 'alice',
        roles: ['api_admin']
      })
    ).rejects.toThrow('commit-time audit failure');
    // The staged role replacement was UNDONE — no half-committed state.
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['member']);
    expect((await stack.directory.effectiveAccess(TENANT, 'alice')).roles).toEqual(['member']);
    expect(stack.audit.entries).toEqual([]);
  });

  it('within() transactions are serialized: one never runs inside another', async () => {
    const stack = makeStack();
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = stack.transactor.within(async () => {
      order.push('first-start');
      await gate;
      order.push('first-end');
    });
    const second = stack.transactor.within(async () => {
      order.push('second-start');
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The queued transaction has not started while the first is open.
    expect(order).toEqual(['first-start']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first-start', 'first-end', 'second-start']);
  });

  it('a concurrent revocation queues behind in-flight governance instead of interleaving', async () => {
    const stack = makeStack();
    await stack.seedUser('admin', ['tenant_admin']);
    await stack.seedUser('alice', ['member']);
    let releaseAudit!: () => void;
    const auditGate = new Promise<void>((resolve) => {
      releaseAudit = resolve;
    });
    const gatedAudit: IdentityAuditWriter = {
      record: async (entry, tx) => {
        await auditGate;
        await stack.audit.record(entry, tx);
      }
    };
    const gatedService = new IdentityAuthorizationService({
      users: stack.users,
      directory: stack.directory,
      transactor: stack.transactor,
      audit: gatedAudit,
      now: () => FIXED_NOW
    });
    // Governance is in flight (inside its transaction, parked in the audit
    // writer) while a direct revocation of the ACTOR queues behind it.
    const governance = gatedService.replaceUserRoles({
      actor: actorOf('admin'),
      tenantId: TENANT,
      userId: 'alice',
      roles: ['api_admin']
    });
    const revocation = stack.transactor.within((tx) =>
      stack.directory.replaceUserRoles({
        tenantId: TENANT,
        userId: 'admin',
        roleIds: ['member'],
        tx
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    releaseAudit();
    await governance;
    await revocation;
    // The governance transaction completed as one unit, THEN the revocation.
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['api_admin']);
    expect((await stack.users.getUser('admin'))?.roles).toEqual(['member']);
    expect(stack.audit.entries).toHaveLength(1);
  });

  it('mutations and audit writes reject foreign transaction handles', async () => {
    const stack = makeStack();
    await stack.seedUser('alice', ['member']);
    const foreign = { directoryTx: 'identity-directory-tx' } as const;
    await expect(
      stack.directory.replaceUserRoles({
        tenantId: TENANT,
        userId: 'alice',
        roleIds: ['member'],
        tx: foreign
      })
    ).rejects.toThrow(/handle/);
    await expect(
      stack.audit.record(
        {
          tenantId: TENANT,
          actorUserId: 'admin',
          action: 'identity.roles.replace',
          resourceType: 'user',
          resourceId: 'alice',
          payload: { roles: ['member'] },
          at: FIXED_NOW.toISOString()
        },
        foreign
      )
    ).rejects.toThrow(/handle/);
    expect((await stack.users.getUser('alice'))?.roles).toEqual(['member']);
    expect(stack.audit.entries).toEqual([]);
  });
});
