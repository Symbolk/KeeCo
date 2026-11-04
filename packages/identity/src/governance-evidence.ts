import { z } from 'zod';
import { authorizationBasisRefSchema, type AuthorizationBasisRef } from '@keeco/contracts';
import { authorizationSnapshotDigest } from './authorization-evidence.js';
import type { IdentityAuditEntry } from './role-directory.js';

const label = z.string().min(1).max(256);
const roleBinding = z.strictObject({
  kind: z.enum(['direct', 'tenant-role']),
  roleId: label,
  roleCode: label,
  status: z.enum(['recorded', 'incomplete']),
  basis: z.array(authorizationBasisRefSchema)
});
export type IdentityRoleBindingEvidence = z.infer<typeof roleBinding>;
/** Original directory observation. Binding receipts do not establish an issuing root. */
export const identityGovernanceAuthoritySchema = z.strictObject({
  bindings: z.array(roleBinding),
  roles: z.array(
    z.strictObject({
      id: label,
      code: label,
      scope: z.enum(['platform', 'tenant']),
      permissions: z.array(z.strictObject({ id: label, code: label }))
    })
  )
});
export type IdentityGovernanceAuthority = z.infer<typeof identityGovernanceAuthoritySchema>;
const governance = z.strictObject({
  schemaVersion: z.literal(1),
  policyVersion: z.literal('identity-role-governance-v1'),
  actorRoles: z.array(label),
  requiredPermission: label.nullable(),
  // Optional only for original historical events and legacy directory adapters.
  authority: identityGovernanceAuthoritySchema.optional()
});
const resolvedRole = z.strictObject({
  id: label,
  code: label,
  scope: z.enum(['platform', 'tenant'])
});
const common = {
  schemaVersion: z.literal(1),
  tenantId: label,
  actorUserId: label,
  resourceId: label,
  at: z.iso.datetime(),
  governance
};
const snapshotSchema = z.discriminatedUnion('action', [
  z.strictObject({
    ...common,
    action: z.literal('identity.roles.replace'),
    resourceType: z.literal('user'),
    command: z.strictObject({ roles: z.array(label), resolvedRoles: z.array(resolvedRole) })
  }),
  z.strictObject({
    ...common,
    action: z.literal('identity.tenant_role.define'),
    resourceType: z.literal('tenant_role'),
    command: z.strictObject({ name: label, permissionTemplate: label })
  }),
  z.strictObject({
    ...common,
    action: z.literal('identity.tenant_role.assign'),
    resourceType: z.literal('tenant_role'),
    command: z.strictObject({ userId: label, scope: z.enum(['tenant', 'team']) })
  })
]);
export type IdentityGovernanceSnapshot = z.infer<typeof snapshotSchema>;
export type IdentityGovernanceReceipt =
  { status: 'recorded'; basis: AuthorizationBasisRef } | { status: 'legacy-incomplete' };

/** Safe projection of an original committed audit. Authentication/transport fields are excluded. */
export function identityGovernanceSnapshot(
  entry: IdentityAuditEntry
): IdentityGovernanceSnapshot | null {
  const p = entry.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const command =
    entry.action === 'identity.roles.replace'
      ? { roles: p.roles, resolvedRoles: p.resolvedRoles }
      : entry.action === 'identity.tenant_role.define'
        ? { name: p.name, permissionTemplate: p.permissionTemplate }
        : { userId: p.userId, scope: p.scope };
  const parsed = snapshotSchema.safeParse({
    schemaVersion: 1,
    tenantId: entry.tenantId,
    actorUserId: entry.actorUserId,
    resourceId: entry.resourceId,
    resourceType: entry.resourceType,
    action: entry.action,
    at: entry.at,
    governance: p.governance,
    command
  });
  if (!parsed.success) return null;
  const value = parsed.data;
  const authority = value.governance.authority;
  if (authority) {
    const codes = (values: string[]) => [...new Set(values)].sort();
    const equal = (a: string[], b: string[]) =>
      JSON.stringify(codes(a)) === JSON.stringify(codes(b));
    if (
      !equal(
        value.governance.actorRoles,
        authority.roles.map((r) => r.code)
      ) ||
      !equal(
        value.governance.actorRoles,
        authority.bindings.map((b) => b.roleCode)
      ) ||
      new Set(authority.roles.map((r) => r.id)).size !== authority.roles.length ||
      new Set(authority.roles.map((r) => r.code)).size !== authority.roles.length ||
      new Set(authority.bindings.map((b) => `${b.kind}:${b.roleId}`)).size !==
        authority.bindings.length ||
      authority.bindings.some(
        (b) =>
          (b.status === 'recorded' && b.basis.length !== (b.kind === 'direct' ? 1 : 2)) ||
          b.basis.some(
            (ref) =>
              ref.authority !== 'account' ||
              ref.domain !== 'identity' ||
              ref.scope.tenantId !== value.tenantId
          )
      ) ||
      (value.governance.requiredPermission !== null &&
        !authority.roles.some((r) =>
          r.permissions.some((p) => p.code === value.governance.requiredPermission)
        ))
    )
      return null;
  }
  if (value.action === 'identity.roles.replace') {
    const roles = [...value.command.roles].sort();
    const resolved = value.command.resolvedRoles.map((role) => role.code).sort();
    if (
      roles.length === 0 ||
      new Set(roles).size !== roles.length ||
      JSON.stringify(roles) !== JSON.stringify(resolved) ||
      value.governance.requiredPermission !== null
    )
      return null;
  } else if (value.governance.requiredPermission !== 'user.create') return null;
  return value;
}

/** The caller must only expose this receipt AFTER the original transaction commits. */
export function identityGovernanceReceipt(
  id: string,
  entry: IdentityAuditEntry
): IdentityGovernanceReceipt {
  const snapshot = identityGovernanceSnapshot(entry);
  if (!snapshot) return { status: 'legacy-incomplete' };
  const parsed = authorizationBasisRefSchema.safeParse({
    authority: 'account',
    domain: 'identity',
    id,
    scope: { tenantId: snapshot.tenantId, userId: snapshot.actorUserId },
    revision: '1',
    contentDigest: authorizationSnapshotDigest(snapshot)
  });
  return parsed.success
    ? { status: 'recorded', basis: parsed.data }
    : { status: 'legacy-incomplete' };
}

/** Historical resolution only; this does not establish current roles, ownership or delegation. */
export function verifyIdentityGovernanceEvidence(
  ref: AuthorizationBasisRef,
  entry: IdentityAuditEntry
): IdentityGovernanceSnapshot | null {
  const basis = authorizationBasisRefSchema.safeParse(ref);
  if (
    !basis.success ||
    basis.data.authority !== 'account' ||
    basis.data.domain !== 'identity' ||
    basis.data.revision !== '1'
  )
    return null;
  const snapshot = identityGovernanceSnapshot(entry);
  if (
    !snapshot ||
    snapshot.tenantId !== basis.data.scope.tenantId ||
    snapshot.actorUserId !== basis.data.scope.userId ||
    authorizationSnapshotDigest(snapshot) !== basis.data.contentDigest
  )
    return null;
  return snapshot;
}
