import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { pgTransaction } from '@keeco/storage';
import { billingPeriod, MonthlyBudgetError, MonthlyBudgetService } from '@keeco/usage';
import type { AdminRouteOptions } from './admin-surfaces.js';
import { listOrganizationTeams } from './organization-directory.js';

type Actor = { tenantId: string; userId: string };
type Gate = (req: FastifyRequest, perm: string, reply: FastifyReply) => Promise<Actor | null>;
class TeamError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}
const missing = () =>
  new TeamError(404, 'not_found', 'Team or member is unavailable in this organization.');
const invalid = (message: string) => new TeamError(400, 'invalid_request', message);
const units = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional();
const fields = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  description: z.string().max(4000).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  parentTeamId: z.string().optional(),
  monthlyTokenLimit: units,
  monthlyCostLimitCents: units,
  memberMonthlyTokenLimit: units,
  memberMonthlyCostLimitCents: units
});
const limits = {
  monthlyTokenLimit: 'monthly_token_limit',
  monthlyCostLimitCents: 'monthly_cost_limit',
  memberMonthlyTokenLimit: 'member_monthly_token_limit',
  memberMonthlyCostLimitCents: 'member_monthly_cost_limit'
} as const;

function target(req: FastifyRequest, bodyKey: string, queryKey: string): string {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const query = req.query as Record<string, unknown>;
  if (
    body[bodyKey] !== undefined &&
    query[queryKey] !== undefined &&
    body[bodyKey] !== query[queryKey]
  )
    throw invalid('Conflicting identifiers.');
  const id = body[bodyKey] ?? query[queryKey];
  if (typeof id !== 'string' || !id) throw invalid('Missing identifier.');
  return id;
}

async function validateParent(
  client: PoolClient,
  tenantId: string,
  id: string,
  parent: string | null
) {
  // Both manual commands and directory synchronization hold the tenant organization lock.
  const rows = (
    await client.query<{ id: string; parent_team_id: string | null }>(
      'SELECT id,parent_team_id FROM teams WHERE tenant_id=$1 AND NOT deleted',
      [tenantId]
    )
  ).rows;
  const parents = new Map(rows.map((row) => [row.id, row.parent_team_id]));
  if (parent && !parents.has(parent)) throw missing();
  parents.set(id, parent);
  for (const rowId of parents.keys()) {
    let current: string | null = rowId;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      current = parents.get(current) ?? null;
    }
    if (seen.has(id) && (current || seen.size > 5)) throw invalid('团队不能成环或超过 5 层。');
  }
}

export function registerOrganizationTeamCommands(
  app: FastifyInstance,
  options: AdminRouteOptions,
  gate: Gate
) {
  const { pool } = options;
  const budget = new MonthlyBudgetService(pool);
  const command = (
    path: string,
    work: (req: FastifyRequest, client: PoolClient, actor: Actor) => Promise<unknown>,
    status = 200,
    handlesQuota = false
  ) => {
    app.post(path, async (req, reply) => {
      const actor = await gate(req, 'team.manage', reply);
      if (!actor) return reply;
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (
        handlesQuota &&
        Object.keys(limits).some((key) => body[key] !== undefined) &&
        !(await options.authorize(actor, 'quota.manage'))
      )
        return reply
          .code(403)
          .send({ error: { code: 'forbidden', message: '需要额度管理权限。' } });
      try {
        const result = await pgTransaction(pool, async (client) => {
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
            `org-sync:${actor.tenantId}`
          ]);
          await client.query(
            "SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))",
            [actor.tenantId]
          );
          return work(req, client, actor);
        });
        return reply.code(status).send(result);
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'invalid_request', message: '成员列表无效。' } });
        if (error instanceof TeamError)
          return reply
            .code(error.status)
            .send({ error: { code: error.code, message: error.message } });
        if (error instanceof MonthlyBudgetError)
          return reply.code(error.httpStatus).send({ error: { code: error.code } });
        if ((error as { constraint?: string }).constraint === 'teams_sibling_name')
          return reply.code(409).send({
            error: {
              code: 'team_name_conflict',
              message: 'team name already exists under the same parent'
            }
          });
        throw error;
      }
    });
  };
  async function audit(
    client: PoolClient,
    actor: Actor,
    teamId: string,
    action: string,
    details: unknown
  ) {
    await client.query(
      `INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES($1,$2,$3,$4,'team',$5,$6,now())`,
      [newEntityId(), actor.tenantId, actor.userId, action, teamId, JSON.stringify(details)]
    );
  }
  const updateTeam =
    (create: boolean) => async (req: FastifyRequest, client: PoolClient, actor: Actor) => {
      const parsed = fields.safeParse(req.body);
      if (!parsed.success || (create && !parsed.data.name)) throw invalid('请核对团队名称和额度。');
      const body = parsed.data;
      const id = create ? newEntityId() : target(req, 'id', 'teamId');
      const previous = create
        ? undefined
        : (
            await client.query(
              'SELECT * FROM teams WHERE id=$1 AND tenant_id=$2 AND NOT deleted FOR UPDATE',
              [id, actor.tenantId]
            )
          ).rows[0];
      if (!create && !previous) throw missing();
      const hasLimits = Object.keys(limits).some(
        (key) => body[key as keyof typeof limits] !== undefined
      );
      if (body.parentTeamId !== undefined)
        await validateParent(client, actor.tenantId, id, body.parentTeamId || null);
      if (create)
        await client.query(
          'INSERT INTO teams(id,tenant_id,name,created_by,parent_team_id) VALUES($1,$2,$3,$4,$5)',
          [id, actor.tenantId, body.name, actor.userId, body.parentTeamId || null]
        );
      const assignments: string[] = [];
      const params: unknown[] = [id, actor.tenantId];
      for (const [key, column] of Object.entries({
        name: 'name',
        status: 'status',
        description: 'description',
        parentTeamId: 'parent_team_id',
        ...limits
      })) {
        const value = body[key as keyof typeof body];
        if (value === undefined) continue;
        params.push(key === 'parentTeamId' ? value || null : value);
        assignments.push(
          column + '=$' + params.length + (key.endsWith('Cents') ? '::numeric/100' : '')
        );
      }
      if (assignments.length)
        await client.query(
          'UPDATE teams SET ' +
            assignments.join(',') +
            ',updated_at=now() WHERE id=$1 AND tenant_id=$2',
          params
        );
      if (
        !create &&
        (hasLimits ||
          body.parentTeamId !== undefined ||
          (body.status !== undefined && body.status !== previous?.status))
      ) {
        const period = (
          await client.query('SELECT billing_cycle_day FROM tenant_quotas WHERE tenant_id=$1', [
            actor.tenantId
          ])
        ).rows[0];
        if (!period && hasLimits) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
        if (period) {
          const affectedTeams = (
            await client.query<{ id: string }>(
              `WITH RECURSIVE branch(id) AS (
            SELECT $1::text UNION SELECT child.id FROM teams child JOIN branch p ON child.parent_team_id=p.id WHERE child.tenant_id=$2 AND NOT child.deleted
          ) SELECT id FROM branch`,
              [id, actor.tenantId]
            )
          ).rows.map((row) => row.id);
          const changesHierarchy = body.parentTeamId !== undefined || body.status !== undefined;
          if (
            changesHierarchy ||
            body.memberMonthlyTokenLimit !== undefined ||
            body.memberMonthlyCostLimitCents !== undefined
          ) {
            const memberIds = (
              await client.query<{ user_id: string }>(
                'SELECT DISTINCT user_id FROM team_members WHERE is_primary AND team_id=ANY($1::text[])',
                [affectedTeams]
              )
            ).rows.map((r) => r.user_id);
            await budget.refreshCurrentLimitsInTransaction(client, actor.tenantId, {
              tenant: false,
              members: true,
              memberIds
            });
          }
          // Existing team snapshots carry consumption and holds; only their limits follow the current hierarchy.
          if (
            changesHierarchy ||
            body.monthlyTokenLimit !== undefined ||
            body.monthlyCostLimitCents !== undefined
          )
            await client.query(
              `WITH RECURSIVE chain AS (
          SELECT id AS leaf,id,parent_team_id,monthly_token_limit,monthly_cost_limit,0 AS depth,ARRAY[id] AS path FROM teams WHERE tenant_id=$1 AND id=ANY($3::text[]) AND NOT deleted AND status='active'
          UNION ALL SELECT c.leaf,t.id,t.parent_team_id,t.monthly_token_limit,t.monthly_cost_limit,c.depth+1,c.path||t.id FROM chain c JOIN teams t ON t.id=c.parent_team_id WHERE t.tenant_id=$1 AND NOT t.deleted AND t.status='active' AND NOT t.id=ANY(c.path)
        ), effective AS (SELECT leaf,
          (array_agg(monthly_token_limit ORDER BY depth) FILTER(WHERE monthly_token_limit>0))[1] AS tokens,
          (array_agg(monthly_cost_limit ORDER BY depth) FILTER(WHERE monthly_cost_limit>0))[1] AS cost FROM chain GROUP BY leaf)
        UPDATE monthly_quotas q SET token_limit=coalesce(nullif(p.token_limit,0)+p.temporary_allowance_tokens,e.tokens,0),
          cost_limit=coalesce(nullif(p.cost_limit,0)+p.temporary_allowance_cost,e.cost,0),updated_at=now()
        FROM effective e LEFT JOIN monthly_quota_policies p ON p.tenant_id=$1 AND p.subject_type='team' AND p.subject_id=e.leaf AND p.status='active'
        WHERE q.tenant_id=$1 AND q.subject_type='team' AND q.subject_id=e.leaf AND q.month=$2`,
              [
                actor.tenantId,
                billingPeriod(new Date(), period.billing_cycle_day).key,
                affectedTeams
              ]
            );
        }
      }
      await audit(client, actor, id, create ? 'team.create' : 'team.update', body);
      return (await listOrganizationTeams(client, actor.tenantId, id))[0];
    };
  command('/api/v1/teams', updateTeam(true), 201, true);
  command('/api/v1/teams/update', updateTeam(false), 200, true);
  command('/api/v1/teams/delete', async (req, client, actor) => {
    const id = target(req, 'id', 'teamId');
    const team = await client.query(
      'SELECT id FROM teams WHERE id=$1 AND tenant_id=$2 AND NOT deleted FOR UPDATE',
      [id, actor.tenantId]
    );
    if (!team.rowCount) throw missing();
    const linked = await client.query(
      'SELECT 1 FROM team_members WHERE team_id=$1 UNION ALL SELECT 1 FROM teams WHERE parent_team_id=$1 AND NOT deleted LIMIT 1',
      [id]
    );
    if (linked.rowCount) throw new TeamError(409, 'team_in_use', '请先移出成员及下级团队。');
    await client.query(
      'UPDATE teams SET deleted=true,updated_at=now() WHERE id=$1 AND tenant_id=$2',
      [id, actor.tenantId]
    );
    await audit(client, actor, id, 'team.delete', {});
    return { id, status: 'deleted' };
  });

  const membership =
    (remove: boolean) => async (req: FastifyRequest, client: PoolClient, actor: Actor) => {
      const teamId = target(req, 'teamId', 'teamId');
      const body = (req.body ?? {}) as Record<string, unknown>;
      // The legacy single-member command manages an association only. The team's
      // directory form explicitly selects a primary department using userIds.
      const primary = !remove && Array.isArray(body.userIds);
      const members = primary
        ? z.array(z.string().min(1)).min(1).max(200).parse(body.userIds)
        : [target(req, 'userId', 'userId')];
      const role = body.role ?? 'member';
      if (typeof role !== 'string' || !role.trim() || role.length > 64)
        throw invalid('无效的团队角色。');
      const uniqueUsers = [...new Set(members)];
      const verifyTargets = async () => {
        const team = await client.query(
          "SELECT id FROM teams WHERE id=$1 AND tenant_id=$2 AND NOT deleted AND ($3 OR status='active') FOR UPDATE",
          [teamId, actor.tenantId, remove || !primary]
        );
        const users = await client.query(
          "SELECT id FROM identity_users WHERE id=ANY($1::text[]) AND tenant_id=$2 AND ($3 OR status='active') ORDER BY id FOR UPDATE",
          [uniqueUsers, actor.tenantId, remove]
        );
        if (!team.rowCount || users.rowCount !== uniqueUsers.length) throw missing();
      };
      await verifyTargets();
      let changedPrimary = false;
      for (const userId of uniqueUsers) {
        if (remove) {
          const removed = await client.query(
            'DELETE FROM team_members WHERE team_id=$1 AND user_id=$2 RETURNING is_primary',
            [teamId, userId]
          );
          if (!removed.rowCount) throw new TeamError(404, 'not_found', 'team member not found');
          changedPrimary ||= Boolean(removed.rows[0]?.is_primary);
        } else {
          if (primary)
            await client.query(
              'UPDATE team_members tm SET is_primary=false FROM teams t WHERE tm.team_id=t.id AND t.tenant_id=$1 AND tm.user_id=$2 AND tm.team_id<>$3 AND tm.is_primary',
              [actor.tenantId, userId, teamId]
            );
          await client.query(
            `INSERT INTO team_members(team_id,user_id,role,added_by,is_primary) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(team_id,user_id) DO UPDATE SET role=CASE WHEN $6 THEN EXCLUDED.role ELSE team_members.role END,added_by=EXCLUDED.added_by,is_primary=(EXCLUDED.is_primary OR team_members.is_primary)`,
            [teamId, userId, role, actor.userId, primary, body.role !== undefined || !primary]
          );
          changedPrimary ||= primary;
        }
        await client.query(
          'DELETE FROM org_sync_memberships WHERE tenant_id=$1 AND team_id=$2 AND user_id=$3',
          [actor.tenantId, teamId, userId]
        );
      }
      if (
        changedPrimary &&
        (await client.query('SELECT 1 FROM tenant_quotas WHERE tenant_id=$1', [actor.tenantId]))
          .rowCount
      )
        await budget.refreshCurrentLimitsInTransaction(client, actor.tenantId, {
          tenant: false,
          members: true,
          memberIds: members
        });
      await verifyTargets();
      await audit(
        client,
        actor,
        teamId,
        remove ? 'team.member.remove' : primary ? 'team.member.primary' : 'team.member.add',
        { userIds: members }
      );
      return remove
        ? { teamId, userId: members[0], status: 'removed' }
        : primary
          ? { teamId, memberCount: members.length }
          : { teamId, userId: members[0], role };
    };
  command('/api/v1/teams/members', membership(false), 201);
  command('/api/v1/teams/members/delete', membership(true));
}
