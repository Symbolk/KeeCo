import type { Pool, PoolClient } from 'pg';
import { MonthlyBudgetService } from '@keeco/usage';
import { pgTransaction } from '@keeco/storage';
import type {
  OrganizationTeamStore,
  OrganizationTeamOperation
} from './organization-team-store.js';
const statements: Record<OrganizationTeamOperation, string> = {
  parents: 'SELECT id,parent_team_id FROM teams WHERE tenant_id=$1 AND NOT deleted',
  organizationLock: 'SELECT pg_advisory_xact_lock(hashtext($1))',
  budgetLock: "SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))",
  audit:
    "INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES($1,$2,$3,$4,'team',$5,$6,now())",
  getTeam: 'SELECT * FROM teams WHERE id=$1 AND tenant_id=$2 AND NOT deleted FOR UPDATE',
  insertTeam:
    'INSERT INTO teams(id,tenant_id,name,created_by,parent_team_id) VALUES($1,$2,$3,$4,$5)',
  cycleDay: 'SELECT billing_cycle_day FROM tenant_quotas WHERE tenant_id=$1',
  descendants: `WITH RECURSIVE branch(id) AS (
            SELECT $1::text UNION SELECT child.id FROM teams child JOIN branch p ON child.parent_team_id=p.id WHERE child.tenant_id=$2 AND NOT child.deleted
          ) SELECT id FROM branch`,
  primaryMembers:
    'SELECT DISTINCT user_id FROM team_members WHERE is_primary AND team_id=ANY($1::text[])',
  refreshTeamLimits: `WITH RECURSIVE chain AS (
          SELECT id AS leaf,id,parent_team_id,monthly_token_limit,monthly_cost_limit,0 AS depth,ARRAY[id] AS path FROM teams WHERE tenant_id=$1 AND id=ANY($3::text[]) AND NOT deleted AND status='active'
          UNION ALL SELECT c.leaf,t.id,t.parent_team_id,t.monthly_token_limit,t.monthly_cost_limit,c.depth+1,c.path||t.id FROM chain c JOIN teams t ON t.id=c.parent_team_id WHERE t.tenant_id=$1 AND NOT t.deleted AND t.status='active' AND NOT t.id=ANY(c.path)
        ), effective AS (SELECT leaf,
          (array_agg(monthly_token_limit ORDER BY depth) FILTER(WHERE monthly_token_limit>0))[1] AS tokens,
          (array_agg(monthly_cost_limit ORDER BY depth) FILTER(WHERE monthly_cost_limit>0))[1] AS cost FROM chain GROUP BY leaf)
        UPDATE monthly_quotas q SET token_limit=coalesce(nullif(p.token_limit,0)+p.temporary_allowance_tokens,e.tokens,0),
          cost_limit=coalesce(nullif(p.cost_limit,0)+p.temporary_allowance_cost,e.cost,0),updated_at=now()
        FROM effective e LEFT JOIN monthly_quota_policies p ON p.tenant_id=$1 AND p.subject_type='team' AND p.subject_id=e.leaf AND p.status='active'
        WHERE q.tenant_id=$1 AND q.subject_type='team' AND q.subject_id=e.leaf AND q.month=$2`,
  existsTeam: 'SELECT id FROM teams WHERE id=$1 AND tenant_id=$2 AND NOT deleted FOR UPDATE',
  hasDependents:
    'SELECT 1 FROM team_members WHERE team_id=$1 UNION ALL SELECT 1 FROM teams WHERE parent_team_id=$1 AND NOT deleted LIMIT 1',
  deleteTeam: 'UPDATE teams SET deleted=true,updated_at=now() WHERE id=$1 AND tenant_id=$2',
  verifyTeam:
    "SELECT id FROM teams WHERE id=$1 AND tenant_id=$2 AND NOT deleted AND ($3 OR status='active') FOR UPDATE",
  verifyUsers:
    "SELECT id FROM identity_users WHERE id=ANY($1::text[]) AND tenant_id=$2 AND ($3 OR status='active') ORDER BY id FOR UPDATE",
  deleteMember: 'DELETE FROM team_members WHERE team_id=$1 AND user_id=$2 RETURNING is_primary',
  clearPrimary:
    'UPDATE team_members tm SET is_primary=false FROM teams t WHERE tm.team_id=t.id AND t.tenant_id=$1 AND tm.user_id=$2 AND tm.team_id<>$3 AND tm.is_primary',
  upsertMember: `INSERT INTO team_members(team_id,user_id,role,added_by,is_primary) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(team_id,user_id) DO UPDATE SET role=CASE WHEN $6 THEN EXCLUDED.role ELSE team_members.role END,added_by=EXCLUDED.added_by,is_primary=(EXCLUDED.is_primary OR team_members.is_primary)`,
  detachSync: 'DELETE FROM org_sync_memberships WHERE tenant_id=$1 AND team_id=$2 AND user_id=$3',
  hasPolicy: 'SELECT 1 FROM tenant_quotas WHERE tenant_id=$1'
};
export class PgOrganizationTeams implements OrganizationTeamStore<PoolClient> {
  readonly budget: MonthlyBudgetService;
  constructor(private readonly pool: Pool) {
    this.budget = new MonthlyBudgetService(pool);
  }
  transaction<T>(_tenantId: string, work: (tx: PoolClient) => Promise<T>) {
    return pgTransaction(this.pool, work);
  }
  execute(tx: PoolClient, operation: OrganizationTeamOperation, values: unknown[]) {
    return tx.query(statements[operation], values);
  }
  async update(tx: PoolClient, id: string, tenantId: string, changes: Record<string, unknown>) {
    const values: unknown[] = [id, tenantId];
    const sets: string[] = [];
    for (const [key, value] of Object.entries(changes)) {
      if (
        ![
          'name',
          'status',
          'description',
          'parent_team_id',
          'monthly_token_limit',
          'monthly_cost_limit',
          'member_monthly_token_limit',
          'member_monthly_cost_limit'
        ].includes(key)
      )
        throw Error('invalid_team_field');
      values.push(value);
      sets.push(key + '=$' + values.length);
    }
    await tx.query(
      'UPDATE teams SET ' + sets.join(',') + ',updated_at=now() WHERE id=$1 AND tenant_id=$2',
      values
    );
  }
  async teamRows(tx: PoolClient | null, tenantId: string, id?: string) {
    return (await (tx ?? this.pool).query(teamRowsSql, [tenantId, id ?? null])).rows;
  }
}

const teamRowsSql = `SELECT t.*, count(u.id)::int AS member_count,
      count(u.id) FILTER (WHERE u.status='active')::int AS active_count
     FROM teams t LEFT JOIN team_members m ON m.team_id=t.id
     LEFT JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=t.tenant_id AND u.status<>'deleted'
     WHERE t.tenant_id=$1 AND NOT t.deleted AND ($2::text IS NULL OR t.id=$2) GROUP BY t.id ORDER BY t.created_at,t.id`;
