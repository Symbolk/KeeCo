import { describe, expect, it } from 'vitest';
import {
  IdentityAuthorizationService,
  InMemoryIdentityAuditLog,
  InMemoryIdentityStore,
  InMemoryRoleDirectoryStore,
  MemoryIdentityTransactor,
  type AuthorizationScope
} from '@keeco/identity';

/**
 * Round 23 (provisioning ↔ directory sync), memory half: createUser — the
 * legacy provisioning path — maintains the directory facts the authorization
 * plane reads, in the same atomic step on both backends. PostgreSQL runs the
 * tenant-anchor upsert and the binding insert inside the createUser
 * transaction (packages/identity/src/pg.ts); the memory twin is the opt-in
 * `provisionTenantAnchors` store plus the binding map it already kept.
 * The PG rehearsal lives in tests/identity-directory-sync-pg.test.ts
 * (written here, executed only by root).
 *
 * Direction contract under test: bindings are the authority, the
 * identity_users.roles projection is derived from them, a post-create
 * rewrite is a no-op, and nothing a provisioning path writes can resurrect
 * a role the directory revoked.
 */

const FIXED_NOW = new Date('2026-09-20T00:00:00Z');
const TENANT = 'tenant-sync';

interface Stack {
  service: IdentityAuthorizationService;
  directory: InMemoryRoleDirectoryStore;
  users: InMemoryIdentityStore;
  provisioned: boolean;
}

/**
 * The composed provisioning topology: the directory reads users through the
 * SAME store the service creates them in (bindings + anchors), mirroring
 * buildApp's PG plane where PgIdentityStore and PgRoleDirectoryStore share
 * one database. `provisioned` toggles the round-23 anchor recording.
 */
function makeStack(provisioned: boolean): Stack {
  const users = new InMemoryIdentityStore(provisioned ? { provisionTenantAnchors: true } : {});
  const directory = new InMemoryRoleDirectoryStore(users, () => FIXED_NOW);
  const service = new IdentityAuthorizationService({
    users,
    directory,
    transactor: new MemoryIdentityTransactor(),
    audit: new InMemoryIdentityAuditLog(),
    now: () => FIXED_NOW
  });
  return { service, directory, users, provisioned };
}

async function createUser(
  stack: Stack,
  id: string,
  roles: readonly string[],
  tenantId = TENANT
): Promise<void> {
  await stack.users.createUser({
    id,
    tenantId,
    email: `${id}@example.com`,
    displayName: id,
    roles: [...roles],
    passwordHash: 'test-hash'
  });
}

const tenantScope = (tenantId = TENANT): AuthorizationScope => ({ kind: 'tenant', tenantId });

describe('directory provisioning sync (memory twin)', () => {
  it('createUser(tenant_admin) authorizes on the first call — no manual tenant registration', async () => {
    const stack = makeStack(true);
    await createUser(stack, 'admin', ['tenant_admin']);
    expect(await stack.directory.getTenantStatus(TENANT)).toBe('active');
    expect(
      await stack.service.authorize({
        subjectId: 'admin',
        scope: tenantScope(),
        permission: 'model.manage'
      })
    ).toEqual({ allowed: true, reason: 'allow' });
  });

  it('createUser(member) is denied not_granted — the tenant is known, the grant is absent', async () => {
    const stack = makeStack(true);
    await createUser(stack, 'member', ['member']);
    expect(
      await stack.service.authorize({
        subjectId: 'member',
        scope: tenantScope(),
        permission: 'model.manage'
      })
    ).toEqual({ allowed: false, reason: 'not_granted' });
  });

  it('the projection equals the bindings and rewriting it is a no-op', async () => {
    const stack = makeStack(true);
    await createUser(stack, 'admin', ['tenant_admin', 'member']);
    const access = await stack.directory.effectiveAccess(TENANT, 'admin');
    expect(access.roles).toEqual(['member', 'tenant_admin']);
    // The projection is the binding set verbatim…
    expect(stack.users.getUserRoleCodes('admin')).toEqual(['tenant_admin', 'member']);
    // …so the REWRITE direction (bindings → projection) changes nothing.
    stack.users.applyUserRoleCodes('admin', stack.users.getUserRoleCodes('admin'));
    expect((await stack.users.getUser('admin'))?.roles).toEqual(['tenant_admin', 'member']);
  });

  it('a tenant suspended before the create stays suspended — the anchor never flips it back', async () => {
    const stack = makeStack(true);
    stack.directory.defineTenantStatus(TENANT, 'suspended');
    await createUser(stack, 'admin', ['tenant_admin']);
    expect(await stack.directory.getTenantStatus(TENANT)).toBe('suspended');
    expect(
      await stack.service.authorize({
        subjectId: 'admin',
        scope: tenantScope(),
        permission: 'model.manage'
      })
    ).toEqual({ allowed: false, reason: 'tenant_suspended' });
  });

  it('suspending the tenant or the account after provisioning gates the next decision', async () => {
    const stack = makeStack(true);
    await createUser(stack, 'admin', ['tenant_admin']);
    const ask = () =>
      stack.service.authorize({
        subjectId: 'admin',
        scope: tenantScope(),
        permission: 'model.manage'
      });
    expect(await ask()).toEqual({ allowed: true, reason: 'allow' });
    await stack.users.setUserStatus('admin', 'suspended', FIXED_NOW.toISOString());
    expect(await ask()).toEqual({ allowed: false, reason: 'subject_inactive' });
    await stack.users.setUserStatus('admin', 'active', FIXED_NOW.toISOString());
    stack.directory.defineTenantStatus(TENANT, 'suspended');
    expect(await ask()).toEqual({ allowed: false, reason: 'tenant_suspended' });
  });

  it('a directory revocation is never resurrected by later provisioning', async () => {
    const stack = makeStack(true);
    await createUser(stack, 'root', ['tenant_admin']);
    await createUser(stack, 'victim', ['tenant_admin']);
    const ask = () =>
      stack.service.authorize({
        subjectId: 'victim',
        scope: tenantScope(),
        permission: 'model.manage'
      });
    expect(await ask()).toEqual({ allowed: true, reason: 'allow' });
    // Governance revocation: bindings replaced, projection rewritten in the
    // same transaction — the authority direction.
    await stack.service.replaceUserRoles({
      actor: { userId: 'root', tenantId: TENANT },
      tenantId: TENANT,
      userId: 'victim',
      roles: ['member']
    });
    expect(await ask()).toEqual({ allowed: false, reason: 'not_granted' });
    expect((await stack.users.getUser('victim'))?.roles).toEqual(['member']);
    // A subsequent provisioning create in the same tenant must not resurrect
    // the revoked role: it maintains only its OWN user's bindings/anchor.
    await createUser(stack, 'newcomer', ['tenant_admin']);
    expect(await ask()).toEqual({ allowed: false, reason: 'not_granted' });
    expect(stack.users.getUserRoleCodes('victim')).toEqual(['member']);
  });

  it('platform users are judged through the platform anchor — never a tenant row', async () => {
    const stack = makeStack(true);
    await createUser(stack, 'sys', ['system_admin'], '');
    // '' is structurally never anchored (0040 rule 2), provisioned or not.
    expect(await stack.directory.getTenantStatus('')).toBeNull();
    expect(stack.users.hasTenantAnchor('')).toBe(false);
    expect(
      await stack.service.authorize({
        subjectId: 'sys',
        scope: { kind: 'platform' },
        permission: 'model.manage'
      })
    ).toEqual({ allowed: true, reason: 'allow' });
  });

  it('the default store keeps the pinned semantics: unregistered tenants stay unknown', async () => {
    const stack = makeStack(false);
    await createUser(stack, 'orphan', ['system_admin'], 'tenant-none');
    expect(stack.users.hasTenantAnchor('tenant-none')).toBe(false);
    expect(await stack.directory.getTenantStatus('tenant-none')).toBeNull();
    expect(
      await stack.service.authorize({
        subjectId: 'orphan',
        scope: tenantScope('tenant-none'),
        permission: 'model.manage'
      })
    ).toEqual({ allowed: false, reason: 'unknown_tenant' });
  });
});
