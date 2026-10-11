import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { Pool } from 'pg';
import { hashPassword, newSessionToken } from './password.js';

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
      provider: OrgSyncInput['provider']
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
    const snapshot = await this.load(input.tenantId, input.provider);
    this.validate(snapshot);
    const snapshotDigest = digest({
      provider: input.provider,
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
        JSON.stringify({ ...snapshot, targetTeamId: input.targetTeamId, strategy: input.strategy })
      ]
    );
    const existingTeams = await this.pool.query<{ external_id: string }>(
      'SELECT external_id FROM org_sync_teams WHERE tenant_id=$1 AND provider=$2',
      [input.tenantId, input.provider]
    );
    const existingUsers = await this.pool.query<{ email: string }>(
      'SELECT email FROM identity_users WHERE tenant_id=$1',
      [input.tenantId]
    );
    const teamIds = new Set(existingTeams.rows.map((row) => row.external_id));
    const emails = new Set(existingUsers.rows.map((row) => row.email));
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
        departmentsCreated: snapshot.departments.filter((row) => !teamIds.has(row.id)).length,
        departmentsUpdated: snapshot.departments.filter((row) => teamIds.has(row.id)).length,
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
        snapshot: OrgSnapshot & { targetTeamId: string; strategy: string };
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
        snapshot.targetTeamId !== input.targetTeamId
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
      for (const department of snapshot.departments) {
        const mapping = await client.query<{ team_id: string }>(
          'SELECT team_id FROM org_sync_teams WHERE tenant_id=$1 AND provider=$2 AND external_id=$3',
          [input.tenantId, input.provider, department.id]
        );
        let teamId = mapping.rows[0]?.team_id;
        if (!teamId) {
          teamId = newEntityId();
          await client.query(
            'INSERT INTO teams (id,tenant_id,name,created_by) VALUES ($1,$2,$3,$4)',
            [teamId, input.tenantId, department.name, input.actorId]
          );
          await client.query(
            'INSERT INTO org_sync_teams (tenant_id,provider,external_id,team_id) VALUES ($1,$2,$3,$4)',
            [input.tenantId, input.provider, department.id, teamId]
          );
          summary.departmentsCreated++;
        } else {
          await client.query(
            'UPDATE teams SET name=$3,updated_at=now() WHERE id=$1 AND tenant_id=$2',
            [teamId, input.tenantId, department.name]
          );
          summary.departmentsUpdated++;
        }
        teams.set(department.id, teamId);
      }
      for (const department of snapshot.departments)
        await client.query('UPDATE teams SET parent_team_id=$3 WHERE tenant_id=$1 AND id=$2', [
          input.tenantId,
          teams.get(department.id),
          department.parentId
            ? (teams.get(department.parentId) ?? input.targetTeamId) || null
            : input.targetTeamId || null
        ]);
      const desired = new Set<string>();
      for (const user of snapshot.users) {
        const email = user.email.trim().toLowerCase();
        const mapped = (
          await client.query<{ id: string }>(
            'SELECT u.id FROM org_sync_users s JOIN identity_users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id WHERE s.tenant_id=$1 AND s.provider=$2 AND s.external_id=$3',
            [input.tenantId, input.provider, user.id]
          )
        ).rows[0];
        let account =
          mapped ??
          (
            await client.query<{ id: string }>(
              'SELECT id FROM identity_users WHERE tenant_id=$1 AND email=$2',
              [input.tenantId, email]
            )
          ).rows[0];
        if (!account) {
          account = { id: newEntityId() };
          await client.query(
            `INSERT INTO identity_users (id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at) VALUES ($1,$2,$3,$4,'active','["member"]',$5,now(),now())`,
            [account.id, input.tenantId, email, user.name, await hashPassword(newSessionToken())]
          );
          await client.query(
            "INSERT INTO identity_user_roles (user_id,role_id) SELECT $1,id FROM identity_roles WHERE code='member'",
            [account.id]
          );
          summary.usersCreated++;
        } else {
          await client.query(
            'UPDATE identity_users SET display_name=$2,email=$3,updated_at=now() WHERE id=$1',
            [account.id, user.name, email]
          );
          summary.usersUpdated++;
        }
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
