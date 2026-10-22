import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import {
  projectCreateSchema,
  projectIdSchema,
  projectRepositorySetSchema,
  type ProjectView,
  type ProjectCatalogView,
  type ProjectRepositoryLink
} from '@keeco/contracts';
import { PgProjectFileTree } from './project-file-tree-pg.js';
import type { ProjectTreeTransfer } from './project-tree-transfer.js';

export type ProjectActor = { tenantId: string; userId: string };
type Query = Pick<Pool, 'query'>;
export class ProjectError extends Error {
  constructor(
    readonly code:
      | 'project_denied'
      | 'project_conflict'
      | 'project_busy'
      | 'project_unavailable'
      | 'project_environment_invalid'
      | 'project_archived'
      | 'project_file_invalid_path'
      | 'project_file_not_found'
      | 'project_file_exists'
      | 'project_file_version_conflict'
      | 'project_file_edit_no_match'
      | 'project_file_edit_ambiguous'
      | 'project_file_too_large'
      | 'project_file_quota',
    message: string
  ) {
    super(message);
  }
}
type Row = {
  id: string;
  name: string;
  description: string;
  lifecycle: 'active' | 'archived';
  revision: number;
  session_count?: string;
  repository_link?: string | null;
  created_at: Date;
  updated_at: Date;
};
const view = (row: Row): ProjectView => ({
  ...(row.repository_link
    ? { repository: JSON.parse(row.repository_link) as ProjectRepositoryLink }
    : {}),
  id: row.id,
  name: row.name,
  description: row.description,
  lifecycle: row.lifecycle,
  revision: row.revision,
  sessionCount: Number(row.session_count ?? 0),
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString()
});

/** Project ownership uses verified identity facts, independently of space type. */
export async function projectOwnerAccount(db: Query, actor: ProjectActor): Promise<string | null> {
  const result = await db.query<{ account_id: string }>(
    `SELECT a.id AS account_id FROM identity_accounts a
     JOIN identity_account_memberships m ON m.account_id=a.id AND m.status='linked'
     JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
     JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active'
     WHERE a.status='active' AND u.id=$2 AND t.id=$1`,
    [actor.tenantId, actor.userId]
  );
  return result.rows.length === 1 ? result.rows[0]!.account_id : null;
}
export async function projectsReady(db: Query): Promise<boolean> {
  const result = await db.query<{ ready: boolean }>(
    "SELECT to_regclass('projects') IS NOT NULL AND to_regclass('project_sessions') IS NOT NULL AS ready"
  );
  return result.rows[0]?.ready === true;
}
export async function readOwnedProject(
  db: Query,
  actor: ProjectActor,
  projectId: string,
  lock = false
): Promise<(Row & { owner_account_id: string }) | null> {
  const accountId = await projectOwnerAccount(db, actor);
  if (!accountId) return null;
  const result = await db.query<Row & { owner_account_id: string }>(
    `SELECT p.*, (SELECT count(*) FROM project_sessions ps JOIN sessions s ON s.id=ps.session_id AND s.tenant_id=ps.tenant_id
       WHERE ps.project_id=p.id AND ps.tenant_id=p.tenant_id AND s.lifecycle<>'tombstoned'
         AND s.owner_type='human' AND s.owner_id=$3) AS session_count
     FROM projects p WHERE p.id=$1 AND p.tenant_id=$2 AND p.owner_user_id=$3
       AND p.owner_account_id=$4 ` + (lock ? 'FOR SHARE' : ''),
    [projectId, actor.tenantId, actor.userId, accountId]
  );
  return result.rows[0] ?? null;
}

/** Called under admission's Session lock; association and input commit together. */
export async function admitProject(
  db: PoolClient,
  input: {
    tenantId: string;
    userId: string | null;
    sessionId: string;
    requestedProjectId?: string;
    newSession: boolean;
  }
): Promise<{ ok: boolean; projectId?: string | null }> {
  // Grouping does not grant access to project materials or change an existing
  // session's execution. Context composition is a separate authorization boundary.
  if (!(await projectsReady(db))) return { ok: !input.requestedProjectId, projectId: null };
  const link = await db.query<{ project_id: string }>(
    'SELECT project_id FROM project_sessions WHERE tenant_id=$1 AND session_id=$2',
    [input.tenantId, input.sessionId]
  );
  const priorId = link.rows[0]?.project_id;
  if (!input.requestedProjectId) return { ok: true, projectId: priorId ?? null };
  if (!input.newSession)
    return { ok: input.requestedProjectId === priorId, projectId: priorId ?? null };
  const projectId = input.requestedProjectId;
  if (!input.userId) return { ok: false };
  const project = await readOwnedProject(
    db,
    { tenantId: input.tenantId, userId: input.userId },
    projectId,
    true
  );
  if (!project || project.lifecycle !== 'active') return { ok: false };
  if (!priorId)
    await db.query(
      'INSERT INTO project_sessions (session_id,tenant_id,project_id,linked_by) VALUES ($1,$2,$3,$4)',
      [input.sessionId, input.tenantId, projectId, input.userId]
    );
  return { ok: true, projectId };
}

/** Trusted import owner supplies an ID reserved before filesystem preparation.
 * The caller's transaction also publishes its durable operation receipt. */
export async function createImportedProject(
  db: PoolClient,
  actor: ProjectActor,
  input: {
    id: string;
    name: string;
    description: string;
    commandKey: string;
    repository: ProjectRepositoryLink;
    snapshot: ProjectTreeTransfer;
  }
): Promise<ProjectView> {
  const id = projectIdSchema.parse(input.id);
  const fields = projectCreateSchema.parse({
    name: input.name,
    description: input.description,
    commandKey: input.commandKey
  });
  const repository = projectRepositorySetSchema.shape.repository.parse(input.repository);
  const account = await projectOwnerAccount(db, actor);
  if (!account) throw new ProjectError('project_denied', '当前账号不可创建项目。');
  const created = await db.query<Row>(
    `INSERT INTO projects(id,tenant_id,owner_account_id,owner_user_id,name,description,repository_link)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [
      id,
      actor.tenantId,
      account,
      actor.userId,
      fields.name,
      fields.description,
      JSON.stringify(repository)
    ]
  );
  await new PgProjectFileTree(db, actor, id).importRoot(input.snapshot);
  const digest = createHash('sha256')
    .update(JSON.stringify([fields.name, fields.description]))
    .digest('hex');
  await db.query(
    `INSERT INTO project_commands(tenant_id,owner_user_id,command_key,digest,project_id)
     VALUES($1,$2,$3,$4,$5)`,
    [actor.tenantId, actor.userId, fields.commandKey, digest, id]
  );
  return view(created.rows[0]!);
}

export class PgProjects {
  constructor(private readonly pool: Pool) {}
  async list(actor: ProjectActor): Promise<ProjectCatalogView> {
    if (!(await projectsReady(this.pool)))
      return { available: false, unavailableReason: 'service_unavailable', projects: [] };
    const account = await projectOwnerAccount(this.pool, actor);
    if (!account)
      return { available: false, unavailableReason: 'identity_unavailable', projects: [] };
    const result = await this.pool.query<Row>(
      `SELECT p.*, (SELECT count(*) FROM project_sessions ps JOIN sessions s ON s.id=ps.session_id AND s.tenant_id=ps.tenant_id
         WHERE ps.project_id=p.id AND ps.tenant_id=p.tenant_id AND s.lifecycle<>'tombstoned'
           AND s.owner_type='human' AND s.owner_id=$2) AS session_count
       FROM projects p WHERE p.tenant_id=$1 AND p.owner_user_id=$2 AND p.owner_account_id=$3
       ORDER BY p.updated_at DESC,p.id LIMIT 200`,
      [actor.tenantId, actor.userId, account]
    );
    return { available: true, projects: result.rows.map(view) };
  }
  async get(actor: ProjectActor, id: string): Promise<ProjectView> {
    if (!(await projectsReady(this.pool)))
      throw new ProjectError('project_unavailable', '项目功能等待服务更新。');
    const row = await readOwnedProject(this.pool, actor, id);
    if (!row) throw new ProjectError('project_denied', '项目不存在或不可访问。');
    return view(row);
  }
  async create(
    actor: ProjectActor,
    input: { name: string; description: string; commandKey: string }
  ): Promise<ProjectView> {
    return this.transaction(async (db) => {
      const account = await projectOwnerAccount(db, actor);
      if (!account)
        throw new ProjectError('project_denied', '当前账号不可创建项目，请检查登录状态。');
      const digest = createHash('sha256')
        .update(JSON.stringify([input.name, input.description]))
        .digest('hex');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        JSON.stringify([actor, input.commandKey])
      ]);
      const prior = await db.query<{ digest: string; project_id: string }>(
        'SELECT digest,project_id FROM project_commands WHERE tenant_id=$1 AND owner_user_id=$2 AND command_key=$3',
        [actor.tenantId, actor.userId, input.commandKey]
      );
      if (prior.rows[0]) {
        if (prior.rows[0].digest !== digest)
          throw new ProjectError('project_conflict', '这次创建请求的内容已变化。');
        const project = await readOwnedProject(db, actor, prior.rows[0].project_id);
        if (!project) throw new ProjectError('project_denied', '项目不可访问。');
        return view(project);
      }
      const id = newEntityId();
      const created = await db.query<Row>(
        'INSERT INTO projects(id,tenant_id,owner_account_id,owner_user_id,name,description) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
        [id, actor.tenantId, account, actor.userId, input.name, input.description]
      );
      await db.query(
        'INSERT INTO project_commands(tenant_id,owner_user_id,command_key,digest,project_id) VALUES ($1,$2,$3,$4,$5)',
        [actor.tenantId, actor.userId, input.commandKey, digest, id]
      );
      return view(created.rows[0]!);
    });
  }
  /** Saved target is metadata, never an access grant or a Git configuration write. */
  async setRepository(
    actor: ProjectActor,
    id: string,
    expectedRevision: number,
    repository: ProjectRepositoryLink | null
  ): Promise<ProjectView> {
    return this.transaction(async (db) => {
      const project = await readOwnedProject(db, actor, id);
      if (!project) throw new ProjectError('project_denied', '项目不存在或不可访问。');
      if (project.lifecycle !== 'active')
        throw new ProjectError('project_archived', '项目已归档，请先恢复项目。');
      const changed = await db.query<Row>(
        `UPDATE projects SET repository_link=$4,revision=revision+1,updated_at=now()
         WHERE id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND revision=$5 AND lifecycle='active' RETURNING *`,
        [
          id,
          actor.tenantId,
          actor.userId,
          repository ? JSON.stringify(repository) : null,
          expectedRevision
        ]
      );
      if (!changed.rows[0])
        throw new ProjectError('project_conflict', '项目已变化，请刷新后重试。');
      return view({ ...changed.rows[0], session_count: project.session_count ?? '0' });
    });
  }
  async update(
    actor: ProjectActor,
    id: string,
    input: {
      expectedRevision: number;
      name: string;
      description: string;
      lifecycle: 'active' | 'archived';
    }
  ): Promise<ProjectView> {
    return this.transaction(async (db) => {
      const project = await readOwnedProject(db, actor, id);
      if (!project) throw new ProjectError('project_denied', '项目不存在或不可访问。');
      const changed = await db.query<Row>(
        `UPDATE projects SET name=$4,description=$5,lifecycle=$6,revision=revision+1,updated_at=now()
         WHERE id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND revision=$7 RETURNING *`,
        [
          id,
          actor.tenantId,
          actor.userId,
          input.name,
          input.description,
          input.lifecycle,
          input.expectedRevision
        ]
      );
      if (!changed.rows[0])
        throw new ProjectError('project_conflict', '项目已变化，请刷新后重试。');
      return view({ ...changed.rows[0], session_count: project.session_count ?? '0' });
    });
  }
  async sessionProjects(
    actor: ProjectActor,
    ids: readonly string[]
  ): Promise<Record<string, string>> {
    if (!ids.length || !(await projectsReady(this.pool))) return {};
    const account = await projectOwnerAccount(this.pool, actor);
    if (!account) return {};
    const rows = await this.pool.query<{ session_id: string; project_id: string }>(
      `SELECT ps.session_id,ps.project_id FROM project_sessions ps JOIN projects p ON p.id=ps.project_id
       WHERE ps.tenant_id=$1 AND p.owner_user_id=$2 AND ps.session_id=ANY($3::text[]) AND p.owner_account_id=$4`,
      [actor.tenantId, actor.userId, ids, account]
    );
    return Object.fromEntries(rows.rows.map((row) => [row.session_id, row.project_id]));
  }
  async sessions(actor: ProjectActor, id: string) {
    await this.get(actor, id);
    const result = await this.pool.query<{
      id: string;
      title: string;
      lifecycle: string;
      revision: number;
      updated_at: Date;
    }>(
      `SELECT s.id,s.title,s.lifecycle,s.revision,s.updated_at FROM project_sessions ps
       JOIN sessions s ON s.id=ps.session_id AND s.tenant_id=ps.tenant_id
       JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id AND m.principal_type='human'
         AND m.principal_id=$3 AND m.status='active'
       WHERE ps.tenant_id=$1 AND ps.project_id=$2 AND s.lifecycle<>'tombstoned'
       ORDER BY s.updated_at DESC,s.id LIMIT 200`,
      [actor.tenantId, id, actor.userId]
    );
    return result.rows.map((row) => ({
      id: row.id,
      title: row.title,
      lifecycle: row.lifecycle,
      revision: Number(row.revision),
      updatedAt: row.updated_at.toISOString()
    }));
  }
  async assign(
    actor: ProjectActor,
    sessionId: string,
    projectId: string | null,
    expectedRevision: number
  ): Promise<void> {
    await this.transaction(async (db) => {
      const sessions = await db.query<{ revision: string }>(
        `SELECT revision FROM sessions WHERE id=$1 AND tenant_id=$2 AND owner_type='human'
         AND owner_id=$3 AND lifecycle<>'tombstoned' FOR UPDATE`,
        [sessionId, actor.tenantId, actor.userId]
      );
      if (!sessions.rows[0] || !(await projectOwnerAccount(db, actor)))
        throw new ProjectError('project_denied', '无权调整此会话的项目。');
      if (Number(sessions.rows[0].revision) !== expectedRevision)
        throw new ProjectError('project_conflict', '会话已变化，请刷新后重试。');
      const busy = await db.query(
        `SELECT 1 FROM agent_runs WHERE session_id=$1 AND tenant_id=$2 AND status IN ('pending','running','canceling')
         UNION ALL SELECT 1 FROM session_inputs WHERE session_id=$1 AND tenant_id=$2 AND kind<>'context'
         AND (status IN ('accepted','queued','steer_pending','attached') OR
           (status IN ('runtime_received','applied') AND NOT EXISTS (
             SELECT 1 FROM agent_runs settled WHERE settled.tenant_id=$2
               AND settled.id IN (session_inputs.claim->>'claimedByRun',session_inputs.claim->>'adoptedByRun')
               AND settled.status IN ('succeeded','failed','canceled'))))
         UNION ALL SELECT 1 FROM session_goals WHERE session_id=$1 AND tenant_id=$2 AND status IN ('active','paused')
         UNION ALL SELECT 1 FROM session_delegations WHERE session_id=$1 AND tenant_id=$2 AND state IN ('pending','dispatched')
         UNION ALL SELECT 1 WHERE session_has_blocking_question($1,$2) LIMIT 1`,
        [sessionId, actor.tenantId]
      );
      if (busy.rowCount)
        throw new ProjectError('project_busy', '请等待当前任务与排队输入结束后再调整项目。');
      if (projectId) {
        const project = await readOwnedProject(db, actor, projectId, true);
        if (!project || project.lifecycle !== 'active')
          throw new ProjectError('project_denied', '项目不可用，请先恢复项目。');
        await db.query(
          `INSERT INTO project_sessions(session_id,tenant_id,project_id,linked_by) VALUES ($1,$2,$3,$4)
           ON CONFLICT(session_id) DO UPDATE SET project_id=EXCLUDED.project_id,linked_by=EXCLUDED.linked_by,linked_at=now()`,
          [sessionId, actor.tenantId, projectId, actor.userId]
        );
      } else
        await db.query('DELETE FROM project_sessions WHERE session_id=$1 AND tenant_id=$2', [
          sessionId,
          actor.tenantId
        ]);
      await db.query(
        'UPDATE sessions SET revision=revision+1,updated_at=now() WHERE id=$1 AND tenant_id=$2',
        [sessionId, actor.tenantId]
      );
    });
  }
  private async transaction<T>(work: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      if (!(await projectsReady(db)))
        throw new ProjectError('project_unavailable', '项目功能等待服务更新。');
      const result = await work(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
}
