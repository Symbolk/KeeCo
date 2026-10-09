import type { PoolClient } from 'pg';
import type { AccountAuthentication } from '@keeco/identity';
import { CoreMemoryError, type MemoryScopeAccess, type MemoryScopeAuthority } from '@keeco/memory';

/** Constructed only from verified HTTP credentials or a sealed execution principal. */
export interface ScopedMemoryActor {
  account?: AccountAuthentication;
  user?: { id: string; tenantId: string };
}
interface Member {
  id: string;
  tenant_id: string;
  kind: string;
  name: string;
}
export class PgMemoryScopeAuthority implements MemoryScopeAuthority<ScopedMemoryActor> {
  async scopes(
    db: PoolClient,
    actor: ScopedMemoryActor,
    lock: boolean
  ): Promise<MemoryScopeAccess[]> {
    let accountId: string | null = null;
    if (actor.account) {
      const account = await db.query<{ id: string }>(
        `SELECT a.id FROM identity_accounts a
         JOIN identity_account_sessions s ON s.account_id=a.id AND s.id=$2 AND s.revoked_at IS NULL AND s.expires_at>now()
         JOIN identity_account_credentials c ON c.account_id=a.id AND c.version=s.credential_version
         WHERE a.id=$1 AND a.status='active' AND a.authentication_mode='account'
         ${lock ? 'FOR SHARE OF a,s,c' : ''}`,
        [actor.account.accountId, actor.account.sessionId]
      );
      if (!account.rows[0]) throw new CoreMemoryError('memory_denied');
      accountId = account.rows[0].id;
    }
    let members: Member[];
    if (accountId) {
      members = (
        await db.query<Member>(
          `SELECT u.id,u.tenant_id,t.kind,t.name FROM identity_account_memberships m
         JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
         JOIN identity_tenants t ON t.id=m.tenant_id AND t.status='active'
         WHERE m.account_id=$1 AND m.status='linked' ORDER BY u.id ${lock ? 'FOR SHARE OF m,u,t' : ''}`,
          [accountId]
        )
      ).rows;
    } else if (actor.user) {
      members = (
        await db.query<Member>(
          `SELECT u.id,u.tenant_id,t.kind,t.name FROM identity_users u
         JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active'
         WHERE u.id=$1 AND u.tenant_id=$2 AND u.status='active' ${lock ? 'FOR SHARE OF u,t' : ''}`,
          [actor.user.id, actor.user.tenantId]
        )
      ).rows;
      if (!members.length) throw new CoreMemoryError('memory_denied');
      // Workspace proof can resolve an already activated personal identity only.
      if (members[0]!.kind === 'personal') {
        accountId =
          (
            await db.query<{ id: string }>(
              `SELECT a.id FROM identity_accounts a JOIN identity_account_memberships m ON m.account_id=a.id
           WHERE m.user_id=$1 AND m.status='linked' AND a.status='active' AND a.authentication_mode='account'
           ${lock ? 'FOR SHARE OF a,m' : ''}`,
              [actor.user.id]
            )
          ).rows[0]?.id ?? null;
      }
    } else throw new CoreMemoryError('memory_denied');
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
        writable: roles.some((r) => r.code === 'system_admin')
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
