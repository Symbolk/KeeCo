import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { ProjectView, ProjectRepositoryLink } from '@keeco/contracts';
import type { SessionAdmissionProjectPort } from './admission-sqlite.js';
import { ProjectError, type PgProjects, type ProjectActor } from './projects-pg.js';
import type { SessionSqliteDatabase, SessionSqlStatement, SessionSqlValue } from './sqlite.js';

export type ProjectRepository = Pick<
  PgProjects,
  'list' | 'get' | 'create' | 'update' | 'sessionProjects' | 'sessions' | 'assign' | 'setRepository'
>;
type Row = Record<string, SessionSqlValue>;
const view = (r: Row): ProjectView => ({
  id: String(r.id),
  name: String(r.name),
  description: String(r.description),
  lifecycle: r.lifecycle as ProjectView['lifecycle'],
  revision: Number(r.revision),
  sessionCount: Number(r.session_count ?? 0),
  createdAt: new Date(Number(r.created_at)).toISOString(),
  updatedAt: new Date(Number(r.updated_at)).toISOString(),
  ...(r.repository_link
    ? { repository: JSON.parse(String(r.repository_link)) as ProjectRepositoryLink }
    : {}),
  ...(r.local_path ? { localFolder: { path: String(r.local_path) } } : {})
});
const owner = `SELECT a.id FROM identity_accounts a JOIN identity_account_memberships m ON m.account_id=a.id AND m.status='linked'
  JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
  JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active'
  WHERE a.status='active' AND t.id=? AND u.id=?`;
// Preserve historical ownership references after an explicitly proven claim.
// Tenant and user guards still apply; this does not union grants or memberships.
const claimedOwners = `WITH RECURSIVE claimed(id,depth) AS (
  SELECT ?,0 UNION ALL
  SELECT h.old_account_id,c.depth+1 FROM identity_account_id_history h
  JOIN claimed c ON h.new_account_id=c.id WHERE c.depth<16
) SELECT id FROM claimed`;

/** SQLite repository for the same project routes and WorkManagement plugin. */
export class SqliteProjects implements ProjectRepository {
  constructor(readonly database: SessionSqliteDatabase) {}
  static async open(database: SessionSqliteDatabase) {
    const version = Number(
      (await database.query("SELECT version FROM keeco_schema_versions WHERE domain='projects'"))
        .rows[0]?.version ?? 0
    );
    if (version <= 1)
      await database.migrate('projects', 1, [
        {
          script: true,
          sql: `
      CREATE TABLE projects(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,owner_account_id TEXT NOT NULL REFERENCES identity_accounts(id),owner_user_id TEXT NOT NULL,
        name TEXT NOT NULL,description TEXT NOT NULL,lifecycle TEXT NOT NULL DEFAULT 'active',revision INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
      CREATE INDEX projects_owner ON projects(tenant_id,owner_user_id,updated_at);
      CREATE TABLE project_commands(tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,command_key TEXT NOT NULL,digest TEXT NOT NULL,project_id TEXT NOT NULL REFERENCES projects(id),PRIMARY KEY(tenant_id,owner_user_id,command_key));
      CREATE TABLE project_sessions(session_id TEXT PRIMARY KEY REFERENCES sessions(id),tenant_id TEXT NOT NULL,project_id TEXT NOT NULL REFERENCES projects(id),linked_by TEXT NOT NULL,linked_at INTEGER NOT NULL);
      CREATE TABLE session_management_creations(tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,command_key TEXT NOT NULL,digest TEXT NOT NULL,session_id TEXT NOT NULL REFERENCES sessions(id),PRIMARY KEY(tenant_id,owner_user_id,command_key));
      CREATE INDEX project_sessions_project ON project_sessions(project_id);
    `
        }
      ]);
    if (version <= 2)
      await database.migrate('projects', 2, [
        { sql: 'UPDATE projects SET revision=1 WHERE revision=0' }
      ]);
    await database.migrate('projects', 3, [
      { sql: 'ALTER TABLE projects ADD COLUMN local_path TEXT' },
      { sql: 'ALTER TABLE projects ADD COLUMN local_device TEXT' },
      { sql: 'ALTER TABLE projects ADD COLUMN local_inode TEXT' },
      {
        sql: 'CREATE UNIQUE INDEX projects_local_folder ON projects(tenant_id,owner_user_id,local_path) WHERE local_path IS NOT NULL'
      }
    ]);
    await database.migrate('project-repository-link', 1, [
      { sql: 'ALTER TABLE projects ADD COLUMN repository_link TEXT' }
    ]);
    return new SqliteProjects(database);
  }
  private async account(actor: ProjectActor) {
    const rows = (await this.database.query(owner, [actor.tenantId, actor.userId])).rows;
    if (rows.length !== 1) throw new ProjectError('project_denied', '当前账号不可访问项目。');
    return String(rows[0]!.id);
  }
  /** Trusted resource owners reuse the same authoritative account resolution. */
  accountId(actor: ProjectActor): Promise<string> {
    return this.account(actor);
  }
  private async rows(actor: ProjectActor, id?: string) {
    const account = await this.account(actor);
    return (
      await this.database.query(
        `SELECT p.*,(SELECT count(*) FROM project_sessions ps JOIN sessions s ON s.id=ps.session_id AND s.tenant_id=ps.tenant_id
      WHERE ps.project_id=p.id AND s.lifecycle<>'tombstoned' AND s.owner_type='human' AND s.owner_id=p.owner_user_id) AS session_count
      FROM projects p WHERE p.tenant_id=? AND p.owner_user_id=? AND p.owner_account_id IN (${claimedOwners}) ${id ? 'AND p.id=?' : ''} ORDER BY p.updated_at DESC,p.id LIMIT 200`,
        [actor.tenantId, actor.userId, account, ...(id ? [id] : [])]
      )
    ).rows;
  }
  async accessGuard(
    actor: ProjectActor,
    id: string,
    revision: number,
    writable: boolean
  ): Promise<SessionSqlStatement> {
    const account = await this.account(actor);
    return {
      sql: `SELECT p.id FROM projects p WHERE p.id=? AND p.tenant_id=? AND p.owner_user_id=? AND p.revision=?
        AND p.owner_account_id IN (${claimedOwners}) AND ? IN (${owner})
        ${writable ? "AND p.lifecycle='active'" : ''}`,
      params: [
        id,
        actor.tenantId,
        actor.userId,
        revision,
        account,
        account,
        actor.tenantId,
        actor.userId
      ],
      expectRows: 1
    };
  }
  async list(actor: ProjectActor) {
    return { available: true, projects: (await this.rows(actor)).map(view) };
  }
  async get(actor: ProjectActor, id: string) {
    const row = (await this.rows(actor, id))[0];
    if (!row) throw new ProjectError('project_denied', '项目不存在或不可访问。');
    return view(row);
  }
  async create(
    actor: ProjectActor,
    input: Parameters<PgProjects['create']>[1],
    /** Trusted host binding only; never parsed from the normal create request. */
    folder?: { path: string; device: string; inode: string },
    /** Trusted clone owner: publish the project, link and receipt in one transaction. */
    publication?: {
      repository: ProjectRepositoryLink;
      statements: (projectId: string) => SessionSqlStatement[];
      validate: () => Promise<void>;
    }
  ) {
    return this.database.coordinate(
      `project-create:${actor.tenantId}:${actor.userId}`,
      async () => {
        const account = await this.account(actor);
        const digest = createHash('sha256')
          .update(
            JSON.stringify([
              input.name,
              input.description,
              ...(folder ? [folder] : []),
              ...(publication ? [publication.repository] : [])
            ])
          )
          .digest('hex');
        const prior = (
          await this.database.query(
            'SELECT digest,project_id FROM project_commands WHERE tenant_id=? AND owner_user_id=? AND command_key=?',
            [actor.tenantId, actor.userId, input.commandKey]
          )
        ).rows[0];
        if (prior) {
          if (prior.digest !== digest)
            throw new ProjectError('project_conflict', '这次创建请求的内容已变化。');
          const project = await this.get(actor, String(prior.project_id));
          if (publication) {
            if (JSON.stringify(project.repository) !== JSON.stringify(publication.repository))
              throw new ProjectError('project_conflict', '项目的仓库关联已变化，请核对原项目。');
            const guard = await this.accessGuard(actor, project.id, project.revision, true);
            await publication.validate();
            await this.database.transaction([guard, ...publication.statements(project.id)]);
          }
          return project;
        }
        if (folder) {
          const existing = (
            await this.database.query(
              'SELECT id FROM projects WHERE tenant_id=? AND owner_user_id=? AND local_path=?',
              [actor.tenantId, actor.userId, folder.path]
            )
          ).rows[0];
          if (existing) {
            if (publication)
              throw new ProjectError(
                'project_conflict',
                '目标目录已经关联另一个项目，请打开已有项目。'
              );
            const project = await this.get(actor, String(existing.id));
            if (project.lifecycle !== 'active')
              throw new ProjectError('project_archived', '此文件夹的项目已归档，请先恢复项目。');
            return project;
          }
        }
        const id = newEntityId(),
          now = Date.now();
        await publication?.validate();
        await this.database.transaction([
          {
            sql: `SELECT id FROM (${owner}) WHERE id=?`,
            params: [actor.tenantId, actor.userId, account],
            expectRows: 1
          },
          {
            sql: 'INSERT INTO projects(id,tenant_id,owner_account_id,owner_user_id,name,description,revision,created_at,updated_at,local_path,local_device,local_inode,repository_link) VALUES(?,?,?,?,?,?,1,?,?,?,?,?,?)',
            params: [
              id,
              actor.tenantId,
              account,
              actor.userId,
              input.name,
              input.description,
              now,
              now,
              folder?.path ?? null,
              folder?.device ?? null,
              folder?.inode ?? null,
              publication ? JSON.stringify(publication.repository) : null
            ]
          },
          {
            sql: 'INSERT INTO project_commands VALUES(?,?,?,?,?)',
            params: [actor.tenantId, actor.userId, input.commandKey, digest, id]
          },
          ...(publication?.statements(id) ?? [])
        ]);
        return this.get(actor, id);
      }
    );
  }
  async localFolder(actor: ProjectActor, id: string) {
    const project = await this.get(actor, id);
    if (project.lifecycle !== 'active')
      throw new ProjectError('project_archived', '项目已归档，请先恢复项目。');
    const row = (await this.rows(actor, id))[0]!;
    if (!row.local_path) return null;
    return {
      path: String(row.local_path),
      device: String(row.local_device),
      inode: String(row.local_inode)
    };
  }
  /** Called only after resolving the remote identity through the connection owner. */
  async setRepository(
    actor: ProjectActor,
    id: string,
    expectedRevision: number,
    repository: ProjectRepositoryLink | null
  ) {
    const project = await this.get(actor, id);
    if (project.lifecycle !== 'active')
      throw new ProjectError('project_archived', '项目已归档，请先恢复项目。');
    if (project.revision !== expectedRevision)
      throw new ProjectError('project_conflict', '项目已变化，请刷新后重试。');
    try {
      await this.database.transaction([
        await this.accessGuard(actor, id, expectedRevision, true),
        {
          sql: 'UPDATE projects SET repository_link=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? RETURNING id',
          params: [
            repository ? JSON.stringify(repository) : null,
            Date.now(),
            id,
            expectedRevision
          ],
          expectRows: 1
        }
      ]);
    } catch (error) {
      // Re-read authorization before reporting a competing project update.
      await this.get(actor, id);
      if ((await this.get(actor, id)).revision !== expectedRevision)
        throw new ProjectError('project_conflict', '项目已变化，请刷新后重试。');
      throw error;
    }
    return this.get(actor, id);
  }
  async update(actor: ProjectActor, id: string, input: Parameters<PgProjects['update']>[2]) {
    await this.get(actor, id);
    const result = await this.database.query(
      `UPDATE projects SET name=?,description=?,lifecycle=?,revision=revision+1,updated_at=?
      WHERE id=? AND tenant_id=? AND owner_user_id=? AND revision=? RETURNING *`,
      [
        input.name,
        input.description,
        input.lifecycle,
        Date.now(),
        id,
        actor.tenantId,
        actor.userId,
        input.expectedRevision
      ]
    );
    if (!result.rows.length)
      throw new ProjectError('project_conflict', '项目已变化，请刷新后重试。');
    return this.get(actor, id);
  }
  async sessionProjects(actor: ProjectActor, ids: readonly string[]) {
    if (!ids.length) return {};
    const account = await this.account(actor);
    const rows = (
      await this.database.query(
        `SELECT ps.session_id,ps.project_id FROM project_sessions ps JOIN projects p ON p.id=ps.project_id AND p.tenant_id=ps.tenant_id
      WHERE p.tenant_id=? AND p.owner_user_id=? AND p.owner_account_id IN (${claimedOwners}) AND ps.session_id IN (${ids.map(() => '?').join(',')})`,
        [actor.tenantId, actor.userId, account, ...ids]
      )
    ).rows;
    return Object.fromEntries(rows.map((r) => [String(r.session_id), String(r.project_id)]));
  }
  async sessions(actor: ProjectActor, id: string) {
    await this.get(actor, id);
    return (
      await this.database.query(
        `SELECT s.id,s.title,s.lifecycle,s.revision,s.updated_at FROM project_sessions ps JOIN sessions s ON s.id=ps.session_id AND s.tenant_id=ps.tenant_id
      JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id AND m.principal_type='human' AND m.principal_id=? AND m.status='active'
      WHERE ps.tenant_id=? AND ps.project_id=? AND s.lifecycle<>'tombstoned' ORDER BY s.updated_at DESC,s.id LIMIT 200`,
        [actor.userId, actor.tenantId, id]
      )
    ).rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      lifecycle: String(r.lifecycle),
      revision: Number(r.revision),
      updatedAt: new Date(Number(r.updated_at)).toISOString()
    }));
  }
  async admit(
    input: Parameters<SessionAdmissionProjectPort['admit']>[0]
  ): ReturnType<SessionAdmissionProjectPort['admit']> {
    const prior = (
      await this.database.query(
        'SELECT project_id FROM project_sessions WHERE tenant_id=? AND session_id=?',
        [input.tenantId, input.sessionId]
      )
    ).rows[0];
    const priorId = typeof prior?.project_id === 'string' ? prior.project_id : null;
    if (!input.requestedProjectId) return { ok: true, projectId: priorId };
    if (!input.newSession) return { ok: priorId === input.requestedProjectId, projectId: priorId };
    if (!input.userId) return { ok: false };
    try {
      const actor = { tenantId: input.tenantId, userId: input.userId };
      const project = await this.get(actor, input.requestedProjectId);
      if (project.lifecycle !== 'active') return { ok: false };
      return {
        ok: true,
        projectId: project.id,
        statements: [
          {
            sql: `SELECT 1 FROM projects WHERE id=? AND tenant_id=? AND owner_user_id=? AND lifecycle='active'`,
            params: [project.id, input.tenantId, input.userId],
            expectRows: 1
          },
          {
            sql: 'INSERT INTO project_sessions(session_id,tenant_id,project_id,linked_by,linked_at) VALUES(?,?,?,?,?)',
            params: [input.sessionId, input.tenantId, project.id, input.userId, Date.now()]
          }
        ]
      };
    } catch (error) {
      if (error instanceof ProjectError) return { ok: false };
      throw error;
    }
  }
  async assign(
    actor: ProjectActor,
    sessionId: string,
    projectId: string | null,
    expectedRevision: number
  ) {
    await this.account(actor);
    if (projectId && (await this.get(actor, projectId)).lifecycle !== 'active')
      throw new ProjectError('project_denied', '项目不可用，请先恢复项目。');
    // The session lock is shared with input admission. SQL guards are repeated
    // in the committing batch so intervening work never slips through.
    await this.database.coordinate(`session:${actor.tenantId}:${sessionId}`, async () => {
      const guard: SessionSqlStatement = {
        sql: `SELECT 1 FROM sessions s WHERE s.id=? AND s.tenant_id=? AND s.owner_type='human' AND s.owner_id=? AND s.lifecycle<>'tombstoned' AND s.revision=?
        AND NOT EXISTS(SELECT 1 FROM agent_runs r WHERE r.session_id=s.id AND r.tenant_id=s.tenant_id AND r.status IN ('pending','running','canceling'))
        AND NOT EXISTS(SELECT 1 FROM session_inputs i WHERE i.session_id=s.id AND i.tenant_id=s.tenant_id AND i.kind<>'context' AND i.status IN ('accepted','queued','steer_pending','attached','runtime_received','applied') AND NOT EXISTS(SELECT 1 FROM agent_runs r WHERE r.id IN (json_extract(i.claim,'$.claimedByRun'),json_extract(i.claim,'$.adoptedByRun')) AND r.status IN ('succeeded','failed','canceled')))
        AND NOT EXISTS(SELECT 1 FROM session_goals g WHERE g.session_id=s.id AND g.tenant_id=s.tenant_id AND g.status IN ('active','paused'))
        AND NOT EXISTS(SELECT 1 FROM session_questions q WHERE q.session_id=s.id AND q.tenant_id=s.tenant_id AND q.status='asked')
        AND NOT EXISTS(SELECT 1 FROM session_delegations d WHERE d.session_id=s.id AND d.tenant_id=s.tenant_id AND d.state IN ('pending','dispatched'))`,
        params: [sessionId, actor.tenantId, actor.userId, expectedRevision],
        expectRows: 1
      };
      const statements: SessionSqlStatement[] = [guard];
      if (projectId)
        statements.push(
          {
            sql: `SELECT 1 FROM projects WHERE id=? AND tenant_id=? AND owner_user_id=? AND lifecycle='active'`,
            params: [projectId, actor.tenantId, actor.userId],
            expectRows: 1
          },
          {
            sql: `INSERT INTO project_sessions VALUES(?,?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET project_id=excluded.project_id,linked_by=excluded.linked_by,linked_at=excluded.linked_at`,
            params: [sessionId, actor.tenantId, projectId, actor.userId, Date.now()]
          }
        );
      else
        statements.push({
          sql: 'DELETE FROM project_sessions WHERE session_id=? AND tenant_id=?',
          params: [sessionId, actor.tenantId]
        });
      statements.push({
        sql: 'UPDATE sessions SET revision=revision+1,updated_at=? WHERE id=? AND tenant_id=?',
        params: [Date.now(), sessionId, actor.tenantId]
      });
      try {
        await this.database.transaction(statements);
      } catch (error) {
        if ((error as { code?: string }).code === 'sqlite_compare_and_swap_failed')
          throw new ProjectError('project_busy', '会话已变化或仍有未完成任务，请刷新后重试。');
        throw error;
      }
    });
  }
}
