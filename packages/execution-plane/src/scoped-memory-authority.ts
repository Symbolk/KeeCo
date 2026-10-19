import type { PoolClient } from 'pg';
import { readResourceIdentity, type AccountAuthentication } from '@keeco/identity';
import {
  CoreMemoryError,
  type MemoryScopeAccess,
  type MemoryScopeAuthority
} from '@keeco/plugins/builtin/memory';

/** Constructed only from verified HTTP credentials or a sealed execution principal. */
export interface ScopedMemoryActor {
  account?: AccountAuthentication;
  user?: { id: string; tenantId: string };
}
export class PgMemoryScopeAuthority implements MemoryScopeAuthority<ScopedMemoryActor> {
  async scopes(
    db: PoolClient,
    actor: ScopedMemoryActor,
    lock: boolean
  ): Promise<MemoryScopeAccess[]> {
    const identity = await readResourceIdentity(db, actor, lock);
    if (!identity) throw new CoreMemoryError('memory_denied');
    const { members } = identity;
    const accountId = identity.personal ? identity.accountId : null;
    const roles = (
      await db.query<{ user_id: string; code: string }>(
        `SELECT ur.user_id,r.code FROM identity_user_roles ur JOIN identity_roles r ON r.id=ur.role_id AND NOT r.deleted
       WHERE ur.user_id=ANY($1::text[]) ORDER BY ur.user_id,r.code ${lock ? 'FOR SHARE OF ur,r' : ''}`,
        [members.map((item) => item.id)]
      )
    ).rows;
    const admin = (id: string) =>
      roles.some((r) => r.user_id === id && ['tenant_admin', 'system_admin'].includes(r.code));
    const scopes: MemoryScopeAccess[] = [
      {
        kind: 'global',
        id: 'public',
        label: '全局记忆',
        writable: roles.some(
          (r) =>
            r.code === 'system_admin' &&
            members.some((m) => m.id === r.user_id && m.tenant_id === '')
        )
      }
    ];
    if (accountId)
      scopes.push({
        kind: 'personal',
        id: accountId,
        label: '个人记忆',
        writable: true,
        accountId
      });
    for (const member of members) {
      // A project is owned work, not a capability granted by a space type.
      // Managed identity proof is sufficient for its own projects, but must not
      // grant account-wide personal memory or another member's project memory.
      const projects = await db.query<{
        id: string;
        name: string;
        lifecycle: string;
        owner_account_id: string;
      }>(
        `SELECT p.id,p.name,p.lifecycle,p.owner_account_id FROM projects p
         JOIN identity_account_memberships pm ON pm.user_id=p.owner_user_id
           AND pm.tenant_id=p.tenant_id AND pm.account_id=p.owner_account_id AND pm.status='linked'
         JOIN identity_accounts pa ON pa.id=p.owner_account_id AND pa.status='active'
         WHERE p.tenant_id=$1 AND p.owner_user_id=$2
           AND ($3::text IS NULL OR p.owner_account_id=$3)
         ORDER BY p.id ${lock ? 'FOR SHARE OF p,pm,pa' : ''}`,
        [member.tenant_id, member.id, accountId]
      );
      for (const project of projects.rows)
        scopes.push({
          kind: 'project',
          id: project.id,
          label: project.name,
          writable: project.lifecycle === 'active',
          accountId: project.owner_account_id,
          tenantId: member.tenant_id
        });
      if (member.kind === 'team')
        scopes.push({
          kind: 'team',
          id: member.tenant_id,
          label: member.name,
          writable: admin(member.id),
          tenantId: member.tenant_id
        });
      const agents = (
        await db.query<{ id: string; name: string; created_by: string }>(
          `SELECT id,name,created_by FROM agents WHERE tenant_id=$1 AND (created_by=$2 OR $3) ORDER BY id ${lock ? 'FOR SHARE' : ''}`,
          [member.tenant_id, member.id, admin(member.id)]
        )
      ).rows;
      for (const agent of agents)
        scopes.push({
          kind: 'agent',
          id: agent.id,
          label: agent.name,
          writable: true,
          tenantId: member.tenant_id
        });
    }
    return scopes.sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));
  }
}
