import type { Pool } from 'pg';
import { authorizationBasisRefSchema, type AuthorizationBasisRef } from '@keeco/contracts';
import { authorizationSnapshotDigest } from './authorization-evidence.js';
import type {
  IdentityGovernanceSnapshot,
  IdentityRoleBindingEvidence
} from './governance-evidence.js';

type Reader = (ref: AuthorizationBasisRef) => Promise<IdentityGovernanceSnapshot | null>;

/** Part of the original audit transaction, never an independent grant writer. */
export async function bindIdentityGovernanceEvidence(
  db: Pick<Pool, 'query'>,
  basis: AuthorizationBasisRef,
  snapshot: IdentityGovernanceSnapshot
): Promise<void> {
  let result;
  let expected = 1;
  if (snapshot.action === 'identity.roles.replace') {
    const roles = (
      await db.query(
        `SELECT r.id,r.code,r.scope FROM identity_user_roles ur
       JOIN identity_users u ON u.id=ur.user_id
       JOIN identity_roles r ON r.id=ur.role_id AND NOT r.deleted
       WHERE u.tenant_id=$1 AND u.id=$2 AND u.status<>'archived' ORDER BY r.id FOR UPDATE OF ur`,
        [snapshot.tenantId, snapshot.resourceId]
      )
    ).rows;
    const ordered = [...snapshot.command.resolvedRoles].sort((a, b) => a.id.localeCompare(b.id));
    if (authorizationSnapshotDigest(roles) !== authorizationSnapshotDigest(ordered))
      throw new Error('identity_governance_binding_changed');
    expected = roles.length;
    result = await db.query(
      'UPDATE identity_user_roles SET governance_basis=$2::jsonb WHERE user_id=$1 RETURNING governance_basis',
      [snapshot.resourceId, JSON.stringify(basis)]
    );
  } else if (snapshot.action === 'identity.tenant_role.define') {
    result = await db.query(
      `UPDATE identity_tenant_roles SET governance_basis=$3::jsonb
       WHERE tenant_id=$1 AND id=$2 AND name=$4 AND permission_template=$5 AND status='active'
       RETURNING governance_basis`,
      [
        snapshot.tenantId,
        snapshot.resourceId,
        JSON.stringify(basis),
        snapshot.command.name,
        snapshot.command.permissionTemplate
      ]
    );
  } else {
    result = await db.query(
      `UPDATE identity_tenant_role_assignments a SET governance_basis=$4::jsonb
       WHERE a.tenant_id=$1 AND a.role_id=$2 AND a.user_id=$3 AND a.scope=$5 AND a.status='active'
       AND EXISTS(SELECT 1 FROM identity_tenant_roles r WHERE r.id=a.role_id AND r.tenant_id=a.tenant_id AND r.status='active')
       AND EXISTS(SELECT 1 FROM identity_users u WHERE u.id=a.user_id AND u.tenant_id=a.tenant_id AND u.status='active')
       RETURNING governance_basis`,
      [
        snapshot.tenantId,
        snapshot.resourceId,
        snapshot.command.userId,
        JSON.stringify(basis),
        snapshot.command.scope
      ]
    );
  }
  if (
    expected === 0 ||
    result.rowCount !== expected ||
    result.rows.some(
      (r) => authorizationSnapshotDigest(r.governance_basis) !== authorizationSnapshotDigest(basis)
    )
  )
    throw new Error('identity_governance_binding_changed');
  // RETURNING can precede an AFTER trigger's changes. Verify the actual stored facts.
  const persisted =
    snapshot.action === 'identity.roles.replace'
      ? await db.query(
          `SELECT ur.governance_basis,r.id,r.code,r.scope FROM identity_user_roles ur
        JOIN identity_users u ON u.id=ur.user_id AND u.tenant_id=$1
        JOIN identity_roles r ON r.id=ur.role_id AND NOT r.deleted
        WHERE ur.user_id=$2 ORDER BY r.id`,
          [snapshot.tenantId, snapshot.resourceId]
        )
      : snapshot.action === 'identity.tenant_role.define'
        ? await db.query(
            `SELECT governance_basis FROM identity_tenant_roles
          WHERE tenant_id=$1 AND id=$2 AND name=$3 AND permission_template=$4 AND status='active'`,
            [
              snapshot.tenantId,
              snapshot.resourceId,
              snapshot.command.name,
              snapshot.command.permissionTemplate
            ]
          )
        : await db.query(
            `SELECT governance_basis FROM identity_tenant_role_assignments
          WHERE tenant_id=$1 AND role_id=$2 AND user_id=$3 AND scope=$4 AND status='active'`,
            [
              snapshot.tenantId,
              snapshot.resourceId,
              snapshot.command.userId,
              snapshot.command.scope
            ]
          );
  if (
    persisted.rows.length !== expected ||
    persisted.rows.some(
      (r) => authorizationSnapshotDigest(r.governance_basis) !== authorizationSnapshotDigest(basis)
    )
  )
    throw new Error('identity_governance_binding_changed');
  if (
    snapshot.action === 'identity.roles.replace' &&
    authorizationSnapshotDigest(
      persisted.rows.map(({ id, code, scope }) => ({ id, code, scope }))
    ) !==
      authorizationSnapshotDigest(
        [...snapshot.command.resolvedRoles].sort((a, b) => a.id.localeCompare(b.id))
      )
  )
    throw new Error('identity_governance_binding_changed');
}

/** Current original binding facts plus verified audit references. This does not decide permission. */
export async function readIdentityRoleBindings(
  db: Pick<Pool, 'query'>,
  tenantId: string,
  userId: string,
  read: Reader
): Promise<IdentityRoleBindingEvidence[]> {
  const rows = (
    await db.query(
      `SELECT 'direct' AS kind,r.id AS role_id,r.code,r.scope AS role_scope,to_jsonb(ur)->'governance_basis' AS assignment_basis,
       NULL::jsonb AS definition_basis,NULL::text AS role_name,NULL::text AS template
     FROM identity_user_roles ur JOIN identity_users u ON u.id=ur.user_id
     JOIN identity_roles r ON r.id=ur.role_id AND NOT r.deleted
     WHERE u.tenant_id=$1 AND u.id=$2 AND u.status='active'
     UNION ALL
     SELECT 'tenant-role',r.id,mapped.code,mapped.scope,to_jsonb(a)->'governance_basis',to_jsonb(r)->'governance_basis',r.name,r.permission_template
     FROM identity_tenant_role_assignments a
     JOIN identity_users u ON u.id=a.user_id AND u.tenant_id=a.tenant_id AND u.status='active'
     JOIN identity_tenant_roles r ON r.id=a.role_id AND r.tenant_id=a.tenant_id AND r.status='active'
     JOIN identity_roles mapped ON mapped.code=r.permission_template AND mapped.scope='tenant' AND NOT mapped.deleted
     WHERE a.tenant_id=$1 AND a.user_id=$2 AND a.status='active' AND a.scope='tenant'
     ORDER BY kind,role_id`,
      [tenantId, userId]
    )
  ).rows;
  const resolve = async (raw: unknown) => {
    const parsed = authorizationBasisRefSchema.safeParse(raw);
    if (!parsed.success) return null;
    const snapshot = await read(parsed.data);
    return snapshot?.tenantId === tenantId ? { basis: parsed.data, snapshot } : null;
  };
  const bindings: IdentityRoleBindingEvidence[] = [];
  for (const row of rows) {
    const assignment = await resolve(row.assignment_basis);
    const refs: AuthorizationBasisRef[] = [];
    let recorded: boolean;
    if (row.kind === 'direct') {
      const s = assignment?.snapshot;
      recorded = !!(
        s?.action === 'identity.roles.replace' &&
        s.resourceId === userId &&
        s.command.resolvedRoles.some(
          (r) => r.id === row.role_id && r.code === row.code && r.scope === row.role_scope
        )
      );
      if (recorded) refs.push(assignment!.basis);
    } else {
      const definition = await resolve(row.definition_basis);
      const s = assignment?.snapshot,
        d = definition?.snapshot;
      const assignmentMatches =
        s?.action === 'identity.tenant_role.assign' &&
        s.resourceId === row.role_id &&
        s.command.userId === userId &&
        s.command.scope === 'tenant';
      const definitionMatches =
        d?.action === 'identity.tenant_role.define' &&
        d.resourceId === row.role_id &&
        d.command.name === row.role_name &&
        d.command.permissionTemplate === row.template;
      if (assignmentMatches) refs.push(assignment!.basis);
      if (definitionMatches) refs.push(definition!.basis);
      recorded = !!(assignmentMatches && definitionMatches);
    }
    bindings.push({
      kind: row.kind,
      roleId: row.role_id,
      roleCode: row.code,
      status: recorded ? 'recorded' : 'incomplete',
      basis: refs
    });
  }
  return bindings;
}
