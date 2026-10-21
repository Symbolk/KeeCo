import type { Pool, PoolClient } from 'pg';
import { readResourceIdentity, type ResourceIdentitySource } from './resource-identity.js';

/** Enterprise grants belong to members, not browser sessions or paired devices.
 * Read live membership and grants on every use; connecting never creates a grant.
 * Team pools keep the existing nearest-configured-ancestor rule. A direct user
 * grant is additional; the tenant pool applies when no team pool is configured.
 */
export async function enterpriseModelAccessAllowed(
  db: Pool | PoolClient,
  source: ResourceIdentitySource,
  tenantId: string,
  modelId: string
): Promise<boolean> {
  const tenant = (
    await db.query<{ kind: string }>('SELECT kind FROM identity_tenants WHERE id=$1', [tenantId])
  ).rows[0];
  // Personal and platform resources retain their existing access policy.
  if (tenant?.kind !== 'organization' && tenant?.kind !== 'team') return true;
  const identity = await readResourceIdentity(db, source);
  const members = identity?.members.filter((member) => member.tenant_id === tenantId) ?? [];
  if (!members.length) return false;
  const result = await db.query<{ allowed: boolean }>(
    `WITH RECURSIVE ancestry AS (
       SELECT t.id,t.parent_team_id,t.id AS root,0 AS depth,ARRAY[t.id] AS path
       FROM teams t JOIN team_members tm ON tm.team_id=t.id
       WHERE t.tenant_id=$1 AND t.status='active' AND NOT t.deleted AND tm.user_id=ANY($3::text[])
       UNION ALL
       SELECT t.id,t.parent_team_id,a.root,a.depth+1,a.path||t.id
       FROM ancestry a JOIN teams t ON t.id=a.parent_team_id
       WHERE t.tenant_id=$1 AND t.status='active' AND NOT t.deleted AND NOT t.id=ANY(a.path)
     ), grants AS (
       SELECT model_catalog_id,scope,subject_id FROM model_grants
       WHERE tenant_id=$1 AND status='active' AND NOT deleted
     ), pools AS (
       SELECT DISTINCT ON (a.root) a.root,a.id FROM ancestry a
       WHERE EXISTS (SELECT 1 FROM grants g WHERE g.scope='team' AND g.subject_id=a.id)
       ORDER BY a.root,a.depth
     ) SELECT EXISTS (
       SELECT 1 FROM grants g WHERE g.model_catalog_id=$2 AND (
         (g.scope='user' AND g.subject_id=ANY($3::text[])) OR
         (g.scope='team' AND g.subject_id IN (SELECT id FROM pools)) OR
         (g.scope='tenant' AND g.subject_id=$1 AND NOT EXISTS (SELECT 1 FROM pools))
       )
     ) AS allowed`,
    [tenantId, modelId, members.map((member) => member.id)]
  );
  return result.rows[0]?.allowed === true;
}
