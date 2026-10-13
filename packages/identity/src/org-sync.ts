import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { Pool, PoolClient } from 'pg';

export interface OrgSnapshot {
  externalOrgId: string;
  departments: { id: string; name: string; parentId: string | null }[];
  users: { id: string; email: string; name: string; departmentIds: string[] }[];
}
export interface OrgSyncInput {
  tenantId: string;
  actorId: string;
  provider: 'feishu' | 'dingtalk';
  strategy: 'merge' | 'replace';
  targetTeamId: string;
  idempotencyKey: string;
  confirmReplace?: boolean;
  snapshotDigest?: string;
  /** Server-derived request hostname; never accepted from the sync body. */
  loginHostname?: string;
}
export class OrgSyncError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export class OrgSyncService {
  constructor(
    private readonly pool: Pool,
    private readonly load: (
      tenantId: string,
      provider: OrgSyncInput['provider'],
      loginHostname?: string
    ) => Promise<OrgSnapshot>
  ) {}

  async preview(input: OrgSyncInput) {
    const tenant = await this.pool.query<{ kind: string }>(
      'SELECT kind FROM identity_tenants WHERE id=$1',
      [input.tenantId]
    );
    if (tenant.rows[0]?.kind !== 'organization')
      throw new OrgSyncError(
        'organization_required',
        'Organization sync requires an organization tenant',
        404
      );
    if (
      input.targetTeamId &&
      !(
        await this.pool.query('SELECT 1 FROM teams WHERE tenant_id=$1 AND id=$2', [
          input.tenantId,
          input.targetTeamId
        ])
      ).rowCount
    )
      throw new OrgSyncError(
        'target_team_missing',
        'Target team does not belong to this tenant',
        404
      );
    const snapshot = await this.load(input.tenantId, input.provider, input.loginHostname);
    this.validate(snapshot);
    for (const user of snapshot.users)
      await this.emailMatch(this.pool, input.tenantId, user.email.trim().toLowerCase());
    const snapshotDigest = digest({
      provider: input.provider,
      loginHostname: input.loginHostname ?? '',
      targetTeamId: input.targetTeamId,
      strategy: input.strategy,
      snapshot
    });
    await this.pool.query(
      'INSERT INTO org_sync_snapshots (tenant_id,digest,provider,snapshot) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,digest) DO UPDATE SET created_at=now()',
      [
        input.tenantId,
        snapshotDigest,
        input.provider,
        JSON.stringify({
          ...snapshot,
          loginHostname: input.loginHostname ?? '',
          targetTeamId: input.targetTeamId,
          strategy: input.strategy
        })
      ]
    );
    const existingTeams = await this.pool.query<{ external_id: string; team_id: string }>(
      'SELECT external_id,team_id FROM org_sync_teams WHERE tenant_id=$1 AND provider=$2',
      [input.tenantId, input.provider]
    );
    const existingUsers = await this.pool.query<{ email: string }>(
      'SELECT email FROM identity_users WHERE tenant_id=$1',
      [input.tenantId]
    );
    const knownTeams = (
      await this.pool.query<{ id: string; name: string; parent_team_id: string | null }>(
        'SELECT id,name,parent_team_id FROM teams WHERE tenant_id=$1 AND deleted=false',
        [input.tenantId]
      )
    ).rows;
    const resolvedTeams = new Map<string, string | null>();
    const pendingTeams = [...snapshot.departments];
    let departmentsUpdated = 0;
    while (pendingTeams.length) {
      const index = pendingTeams.findIndex(
        (d) => d.parentId === null || resolvedTeams.has(d.parentId)
      );
      const department = pendingTeams.splice(index, 1)[0]!;
      const parentId =
        department.parentId === null
          ? input.targetTeamId || null
          : resolvedTeams.get(department.parentId);
      const destinationRoot =
        input.provider === 'feishu' &&
        department.id === '0' &&
        department.parentId === null &&
        input.targetTeamId;
      const existing =
        existingTeams.rows.find((r) => r.external_id === department.id)?.team_id ||
        destinationRoot ||
        (department.parentId !== null && !parentId
          ? undefined
          : knownTeams.find((t) => t.name === department.name && t.parent_team_id === parentId)
              ?.id);
      resolvedTeams.set(department.id, existing || null);
      if (existing) departmentsUpdated++;
    }
    const emails = new Set(existingUsers.rows.map((row) => row.email.trim().toLowerCase()));
    const mappedUsers = await this.pool.query<{ external_id: string }>(
      'SELECT external_id FROM org_sync_users WHERE tenant_id=$1 AND provider=$2',
      [input.tenantId, input.provider]
    );
    const mappedIds = new Set(mappedUsers.rows.map((row) => row.external_id));
    return {
      source: input.provider,
      externalOrgId: snapshot.externalOrgId,
      mode: 'dry_run',
      strategy: input.strategy,
      snapshotDigest,
      summary: {
        departmentsCreated: snapshot.departments.length - departmentsUpdated,
        departmentsUpdated,
        usersCreated: snapshot.users.filter(
          (row) => !mappedIds.has(row.id) && !emails.has(row.email.trim().toLowerCase())
        ).length,
        usersUpdated: snapshot.users.filter(
          (row) => mappedIds.has(row.id) || emails.has(row.email.trim().toLowerCase())
        ).length,
        membershipsUpserted: snapshot.users.reduce(
          (count, row) => count + row.departmentIds.length,
          0
        )
      },
      issues: []
    };
  }

  async apply(input: OrgSyncInput) {
    if (!input.snapshotDigest || !input.idempotencyKey || input.idempotencyKey.length > 200)
      throw new OrgSyncError(
        'invalid_sync_request',
        'Snapshot digest and idempotency key are required'
      );
    if (input.strategy === 'replace' && !input.confirmReplace)
      throw new OrgSyncError(
        'replace_confirmation_required',
        'Replace requires explicit confirmation'
      );
    const requestDigest = digest({ ...input, idempotencyKey: undefined });
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `org-sync:${input.tenantId}`
      ]);
      const previous = await client.query<{
        request_digest: string;
        result: Record<string, unknown>;
      }>(
        'SELECT request_digest,result FROM org_sync_operations WHERE tenant_id=$1 AND idempotency_key=$2',
        [input.tenantId, input.idempotencyKey]
      );
      if (previous.rows[0]) {
        if (previous.rows[0].request_digest !== requestDigest)
          throw new OrgSyncError(
            'idempotency_conflict',
            'Idempotency key belongs to a different sync',
            409
          );
        await client.query('COMMIT');
        return { ...previous.rows[0].result, reused: true };
      }
      const stored = await client.query<{
        snapshot: OrgSnapshot & { targetTeamId: string; strategy: string; loginHostname?: string };
        provider: string;
      }>(
        "SELECT snapshot,provider FROM org_sync_snapshots WHERE tenant_id=$1 AND digest=$2 AND created_at > now() - interval '1 hour'",
        [input.tenantId, input.snapshotDigest]
      );
      const snapshot = stored.rows[0]?.snapshot;
      if (
        !snapshot ||
        stored.rows[0]?.provider !== input.provider ||
        snapshot.strategy !== input.strategy ||
        snapshot.targetTeamId !== input.targetTeamId ||
        (snapshot.loginHostname ?? '') !== (input.loginHostname ?? '')
      )
        throw new OrgSyncError(
          'snapshot_conflict',
          'Preview expired or does not match this operation',
          409
        );
      this.validate(snapshot);
      if (
        input.targetTeamId &&
        !(
          await client.query('SELECT 1 FROM teams WHERE tenant_id=$1 AND id=$2', [
            input.tenantId,
            input.targetTeamId
          ])
        ).rowCount
      )
        throw new OrgSyncError(
          'target_team_missing',
          'Target team does not belong to this tenant',
          404
        );
      const tenant = await client.query<{ kind: string }>(
        'SELECT kind FROM identity_tenants WHERE id=$1 FOR UPDATE',
        [input.tenantId]
      );
      if (tenant.rows[0]?.kind !== 'organization')
        throw new OrgSyncError(
          'organization_required',
          'Organization sync requires an organization tenant',
          404
        );
      const summary = {
        departmentsCreated: 0,
        departmentsUpdated: 0,
        usersCreated: 0,
        usersUpdated: 0,
        membershipsUpserted: 0,
        membershipsRemoved: 0
      };
      await client.query(
        'INSERT INTO org_sync_sources (tenant_id,provider,external_org_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [input.tenantId, input.provider, snapshot.externalOrgId]
      );
      const source = await client.query<{ external_org_id: string }>(
        'SELECT external_org_id FROM org_sync_sources WHERE tenant_id=$1 AND provider=$2',
        [input.tenantId, input.provider]
      );
      if (source.rows[0]?.external_org_id !== snapshot.externalOrgId)
        throw new OrgSyncError(
          'source_organization_conflict',
          'Sync source changed organization; explicit migration is required',
          409
        );
      const teams = new Map<string, string>();
      const pending = [...snapshot.departments];
      while (pending.length) {
        const index = pending.findIndex((d) => d.parentId === null || teams.has(d.parentId));
        const department = pending.splice(index, 1)[0]!;
        const parentId = department.parentId
          ? teams.get(department.parentId)!
          : input.targetTeamId || null;
        // The Feishu synthetic root represents the selected destination itself.
        const destinationRoot =
          input.provider === 'feishu' &&
          department.id === '0' &&
          department.parentId === null &&
          input.targetTeamId;
        const mapping = await client.query<{ team_id: string }>(
          'SELECT team_id FROM org_sync_teams WHERE tenant_id=$1 AND provider=$2 AND external_id=$3',
          [input.tenantId, input.provider, department.id]
        );
        let teamId = mapping.rows[0]?.team_id;
        if (destinationRoot && teamId && teamId !== input.targetTeamId)
          throw new OrgSyncError(
            'target_team_conflict',
            '已同步的组织根团队与目标团队不同，请保持原同步去向。',
            409
          );
        if (!teamId) {
          const existing = await client.query<{ id: string }>(
            'SELECT id FROM teams WHERE tenant_id=$1 AND parent_team_id IS NOT DISTINCT FROM $2 AND name=$3 AND deleted=false',
            [input.tenantId, parentId, department.name]
          );
          teamId = destinationRoot || existing.rows[0]?.id;
          if (!teamId) {
            teamId = newEntityId();
            await client.query(
              'INSERT INTO teams (id,tenant_id,name,created_by,parent_team_id) VALUES ($1,$2,$3,$4,$5)',
              [teamId, input.tenantId, department.name, input.actorId, parentId]
            );
            summary.departmentsCreated++;
          } else summary.departmentsUpdated++;
          await client.query(
            'INSERT INTO org_sync_teams (tenant_id,provider,external_id,team_id) VALUES ($1,$2,$3,$4)',
            [input.tenantId, input.provider, department.id, teamId]
          );
        } else {
          if (!destinationRoot) {
            if (teamId === parentId)
              throw new OrgSyncError('target_team_conflict', '同步目标不能位于来源团队内部。', 409);
            await client.query(
              'UPDATE teams SET name=$3,parent_team_id=$4,updated_at=now() WHERE id=$1 AND tenant_id=$2',
              [teamId, input.tenantId, department.name, parentId]
            );
          }
          summary.departmentsUpdated++;
        }
        teams.set(department.id, teamId);
      }
      const desired = new Set<string>();
      for (const user of snapshot.users) {
        const email = user.email.trim().toLowerCase();
        const mapped = (
          await client.query<{ id: string }>(
            'SELECT u.id FROM org_sync_users s JOIN identity_users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id WHERE s.tenant_id=$1 AND s.provider=$2 AND s.external_id=$3',
            [input.tenantId, input.provider, user.id]
          )
        ).rows[0];
        const matches = await this.emailMatch(client, input.tenantId, email);
        if (mapped && matches.userId && mapped.id !== matches.userId)
          throw new OrgSyncError(
            'org_email_conflict',
            '飞书成员绑定与邮箱对应账号冲突，已停止同步。',
            409
          );
        let account = mapped ?? (matches.userId ? { id: matches.userId } : undefined);
        if (mapped && matches.accountId) {
          const owner = await client.query<{ account_id: string }>(
            'SELECT account_id FROM identity_account_memberships WHERE user_id=$1',
            [mapped.id]
          );
          if (owner.rows[0] && owner.rows[0].account_id !== matches.accountId)
            throw new OrgSyncError(
              'org_email_conflict',
              '飞书邮箱已属于其他账号，已停止同步。',
              409
            );
        }
        if (!account) {
          account = { id: newEntityId() };
          await client.query(
            `INSERT INTO identity_users (id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at) VALUES ($1,$2,$3,$4,'active','["member"]',$5,now(),now())`,
            [account.id, input.tenantId, email, user.name, 'unusable:directory']
          );
          await client.query(
            "INSERT INTO identity_user_roles (user_id,role_id) SELECT $1,id FROM identity_roles WHERE code='member'",
            [account.id]
          );
          summary.usersCreated++;
          if (matches.accountId)
            await client.query(
              'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3)',
              [account.id, matches.accountId, input.tenantId]
            );
        } else {
          await client.query(
            'UPDATE identity_users SET display_name=$2,email=$3,updated_at=now() WHERE id=$1',
            [account.id, user.name, email]
          );
          summary.usersUpdated++;
        }
        if (matches.accountId)
          await client.query(
            'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3) ON CONFLICT(user_id) DO NOTHING',
            [account.id, matches.accountId, input.tenantId]
          );
        await client.query(
          'INSERT INTO org_sync_users (tenant_id,provider,external_id,user_id) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,provider,external_id) DO NOTHING',
          [input.tenantId, input.provider, user.id, account.id]
        );
        for (const departmentId of new Set(user.departmentIds)) {
          const teamId = teams.get(departmentId)!;
          desired.add(`${teamId}:${account.id}`);
          const inserted = await client.query(
            'INSERT INTO team_members (team_id,user_id,added_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING team_id',
            [teamId, account.id, input.actorId]
          );
          if (inserted.rowCount)
            await client.query(
              'INSERT INTO org_sync_memberships (tenant_id,provider,team_id,user_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
              [input.tenantId, input.provider, teamId, account.id]
            );
          summary.membershipsUpserted++;
        }
      }
      if (input.strategy === 'replace') {
        const owned = await client.query<{ team_id: string; user_id: string }>(
          'SELECT team_id,user_id FROM org_sync_memberships WHERE tenant_id=$1 AND provider=$2',
          [input.tenantId, input.provider]
        );
        for (const row of owned.rows)
          if (!desired.has(`${row.team_id}:${row.user_id}`)) {
            await client.query('DELETE FROM team_members WHERE team_id=$1 AND user_id=$2', [
              row.team_id,
              row.user_id
            ]);
            await client.query(
              'DELETE FROM org_sync_memberships WHERE tenant_id=$1 AND provider=$2 AND team_id=$3 AND user_id=$4',
              [input.tenantId, input.provider, row.team_id, row.user_id]
            );
            summary.membershipsRemoved++;
          }
      }
      const runId = newEntityId();
      const result = {
        runId,
        source: input.provider,
        externalOrgId: snapshot.externalOrgId,
        mode: 'apply',
        strategy: input.strategy,
        snapshotDigest: input.snapshotDigest,
        summary,
        issues: []
      };
      await client.query(
        "INSERT INTO org_import_runs (id,tenant_id,mode,source,status,summary,created_by) VALUES ($1,$2,'apply',$3,'completed',$4,$5)",
        [runId, input.tenantId, input.provider, JSON.stringify(summary), input.actorId]
      );
      await client.query(
        'INSERT INTO org_sync_operations (tenant_id,idempotency_key,request_digest,result) VALUES ($1,$2,$3,$4)',
        [input.tenantId, input.idempotencyKey, requestDigest, JSON.stringify(result)]
      );
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async emailMatch(db: Pool | PoolClient, tenantId: string, email: string) {
    const members = await db.query<{ id: string; status: string }>(
      'SELECT id,status FROM identity_users WHERE tenant_id=$1 AND lower(btrim(email))=$2',
      [tenantId, email]
    );
    const accounts = await db.query<{ id: string; status: string }>(
      `SELECT DISTINCT a.id,a.status FROM identity_accounts a WHERE a.id IN (
        SELECT account_id FROM identity_account_credentials WHERE email=$1
        UNION SELECT m.account_id FROM identity_account_memberships m JOIN identity_users u ON u.id=m.user_id
        WHERE lower(btrim(u.email))=$1 AND m.status='linked' AND u.id=a.owner_user_id)`,
      [email]
    );
    if (members.rows.length > 1 || accounts.rows.length > 1)
      throw new OrgSyncError(
        'org_email_conflict',
        '邮箱对应多个已有账号，需先核验归属，未创建重复账号。',
        409
      );
    if (
      members.rows.some((r) => r.status !== 'active') ||
      accounts.rows.some((r) => r.status !== 'active')
    )
      throw new OrgSyncError(
        'org_email_conflict',
        '邮箱对应账号已停用，不能通过同步恢复访问。',
        409
      );
    const accountId = accounts.rows[0]?.id;
    if (accountId) {
      const existing = await db.query<{ user_id: string; status: string }>(
        'SELECT user_id,status FROM identity_account_memberships WHERE account_id=$1 AND tenant_id=$2',
        [accountId, tenantId]
      );
      if (
        existing.rows.some(
          (r) => r.status !== 'linked' || (members.rows[0] && r.user_id !== members.rows[0].id)
        )
      )
        throw new OrgSyncError(
          'org_email_conflict',
          '已有企业成员关系与邮箱不一致，需核验后关联。',
          409
        );
      return { accountId, userId: existing.rows[0]?.user_id ?? members.rows[0]?.id };
    }
    return { accountId, userId: members.rows[0]?.id };
  }

  private validate(snapshot: OrgSnapshot) {
    if (
      !snapshot ||
      typeof snapshot.externalOrgId !== 'string' ||
      !snapshot.externalOrgId ||
      !Array.isArray(snapshot.departments) ||
      !Array.isArray(snapshot.users) ||
      snapshot.departments.length > 1000 ||
      snapshot.users.length > 10000
    )
      throw new OrgSyncError('invalid_snapshot', 'Organization snapshot is invalid or too large');
    const ids = new Set(snapshot.departments.map((item) => item.id));
    const users = new Set<string>();
    const emails = new Set<string>();
    if (ids.size !== snapshot.departments.length)
      throw new OrgSyncError('invalid_snapshot', 'Duplicate department');
    for (const department of snapshot.departments) {
      if (
        typeof department.id !== 'string' ||
        !department.id ||
        typeof department.name !== 'string' ||
        !department.name.trim()
      )
        throw new OrgSyncError('invalid_snapshot', 'Invalid department');
      if (
        department.parentId !== null &&
        (typeof department.parentId !== 'string' || !ids.has(department.parentId))
      )
        throw new OrgSyncError('invalid_snapshot', 'Department parent outside snapshot');
      const seen = new Set<string>([department.id]);
      let parent = department.parentId;
      while (parent && ids.has(parent)) {
        if (seen.has(parent)) throw new OrgSyncError('invalid_snapshot', 'Department cycle');
        seen.add(parent);
        parent = snapshot.departments.find((item) => item.id === parent)!.parentId;
      }
    }
    for (const user of snapshot.users) {
      const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
      if (
        typeof user.id !== 'string' ||
        !user.id ||
        typeof user.name !== 'string' ||
        !user.name.trim() ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        users.has(user.id) ||
        emails.has(email) ||
        !Array.isArray(user.departmentIds) ||
        user.departmentIds.some((id) => !ids.has(id))
      )
        throw new OrgSyncError(
          'invalid_snapshot',
          'Users require unique identities/emails and valid departments'
        );
      users.add(user.id);
      emails.add(email);
    }
  }
}
