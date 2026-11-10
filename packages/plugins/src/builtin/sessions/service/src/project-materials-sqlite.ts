import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { ProjectMaterialView } from '@keeco/contracts';
import { SqliteProjects } from './projects-sqlite.js';
import { SqliteProjectFiles } from './project-files-sqlite.js';
import { ProjectError, type ProjectActor } from './projects-pg.js';
import type { PgProjectMaterials, ProjectMaterialDocument } from './project-materials.js';
import { SQLITE_SESSION_RECOVERY_FILTER } from './sqlite.js';
import type { SessionSqliteDatabase, SessionSqlValue } from './sqlite.js';

type Row = Record<string, SessionSqlValue>;
export interface MaterialDocumentReader {
  readDocument(actor: ProjectActor, id: string, version: number): Promise<ProjectMaterialDocument>;
}
export class SqliteProjectMaterials implements Pick<PgProjectMaterials, 'list' | 'add' | 'remove'> {
  private readonly projects: SqliteProjects;
  private readonly files: SqliteProjectFiles;
  constructor(
    private readonly db: SessionSqliteDatabase,
    private readonly documents: MaterialDocumentReader
  ) {
    this.projects = new SqliteProjects(db);
    this.files = new SqliteProjectFiles(db);
  }
  static async open(db: SessionSqliteDatabase, documents: MaterialDocumentReader) {
    await db.migrate('project-materials', 1, [
      {
        script: true,
        sql: `CREATE TABLE project_materials(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,project_id TEXT NOT NULL REFERENCES projects(id),document_id TEXT NOT NULL,pinned_version INTEGER NOT NULL,pinned_digest TEXT NOT NULL,format TEXT NOT NULL,title TEXT NOT NULL,added_by TEXT NOT NULL,added_at INTEGER NOT NULL,removed_at INTEGER,UNIQUE(tenant_id,project_id,document_id));
    CREATE TABLE project_material_commands(tenant_id TEXT NOT NULL,owner_user_id TEXT NOT NULL,command_key TEXT NOT NULL,digest TEXT NOT NULL,material_id TEXT NOT NULL REFERENCES project_materials(id),PRIMARY KEY(tenant_id,owner_user_id,command_key));`
      }
    ]);
    return new SqliteProjectMaterials(db, documents);
  }
  private async view(actor: ProjectActor, r: Row): Promise<ProjectMaterialView> {
    let current: number | null = null;
    try {
      current = (await this.documents.readDocument(actor, String(r.document_id), 0)).version;
    } catch (e) {
      if (!(e instanceof Error) || !('code' in e) || e.code !== 'document_not_found') throw e;
    }
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      kind: 'document',
      documentId: String(r.document_id),
      title: String(r.title),
      format: String(r.format),
      pinnedVersion: Number(r.pinned_version),
      pinnedDigest: String(r.pinned_digest),
      lifecycle: r.removed_at === null ? 'active' : 'removed',
      source:
        current === null ? 'missing' : current > Number(r.pinned_version) ? 'revised' : 'current',
      currentVersion: current,
      addedAt: new Date(Number(r.added_at)).toISOString(),
      removedAt: r.removed_at === null ? null : new Date(Number(r.removed_at)).toISOString()
    };
  }
  async list(actor: ProjectActor, id: string) {
    await this.projects.get(actor, id);
    const rows = (
      await this.db.query(
        'SELECT * FROM project_materials WHERE tenant_id=? AND project_id=? ORDER BY removed_at IS NOT NULL,added_at DESC,id LIMIT 200',
        [actor.tenantId, id]
      )
    ).rows;
    return Promise.all(rows.map((r) => this.view(actor, r)));
  }
  async searchSessions(actor: ProjectActor, sessionId: string, query: string, limit: number) {
    const { projectId } = await this.files.target(actor, sessionId);
    const rows = (
      await this.db.query(
        `WITH messages AS (
              SELECT s.id,s.title,i.id AS item_id,i.kind,i.updated_at,s.updated_at AS session_updated,i.through_seq,
                CASE WHEN i.kind='user_message' THEN COALESCE(json_extract(si.content,'$.text'),json_extract(i.payload,'$.text'),json_extract(i.payload,'$.detail'),'')
                ELSE COALESCE((SELECT group_concat(json_extract(block.value,'$.text'),'') FROM json_each(c.receipt,'$.blocks') block WHERE json_extract(block.value,'$.type')='text'),json_extract(c.receipt,'$.result.text'),json_extract(i.payload,'$.text'),json_extract(i.payload,'$.detail'),'') END AS detail
              FROM project_sessions ps JOIN sessions s ON s.id=ps.session_id AND s.tenant_id=ps.tenant_id
              JOIN session_items i ON i.session_id=s.id AND i.tenant_id=s.tenant_id
              LEFT JOIN session_inputs si ON si.id=json_extract(i.payload,'$.inputId') AND si.session_id=s.id AND si.tenant_id=s.tenant_id
              LEFT JOIN agent_runs ar ON ar.id=json_extract(i.payload,'$.runId') AND ar.session_id=s.id AND ar.tenant_id=s.tenant_id
              LEFT JOIN agent_call_correlations c ON c.run_id=ar.id AND c.call_id=json_extract(i.payload,'$.callId') AND c.kind='model' AND c.dispatch_state='completed'
              WHERE ps.project_id=? AND ps.tenant_id=? AND s.owner_type='human' AND s.owner_id=? AND s.id<>? AND s.lifecycle<>'tombstoned'
                AND i.kind IN ('user_message','agent_message') AND i.audience='members' AND ${SQLITE_SESSION_RECOVERY_FILTER.replaceAll('session_items.', 'i.')}
            ) SELECT * FROM messages WHERE instr(lower(detail),lower(?))>0 ORDER BY session_updated DESC,through_seq DESC LIMIT ?`,
        [projectId, actor.tenantId, actor.userId, sessionId, query, Math.min(limit, 20)]
      )
    ).rows;
    return {
      project: { id: projectId, name: '' },
      hits: rows.map((r) => ({
        sessionId: String(r.id),
        sessionTitle: String(r.title),
        itemId: String(r.item_id),
        kind: String(r.kind),
        excerpt: String(r.detail).slice(
          Math.max(0, String(r.detail).toLowerCase().indexOf(query.toLowerCase()) - 80),
          Math.max(0, String(r.detail).toLowerCase().indexOf(query.toLowerCase()) - 80) + 360
        ),
        updatedAt: new Date(Number(r.updated_at)).toISOString()
      }))
    };
  }
  async add(
    actor: ProjectActor,
    id: string,
    input: Parameters<PgProjectMaterials['add']>[2],
    resolve: Parameters<PgProjectMaterials['add']>[3]
  ) {
    return this.db.coordinate(`project-material:${actor.tenantId}:${actor.userId}`, async () => {
      const guard = await this.files.guard(actor, id, true);
      const digest = createHash('sha256')
        .update(JSON.stringify([id, input.documentId]))
        .digest('hex');
      const prior = (
        await this.db.query(
          'SELECT digest,material_id FROM project_material_commands WHERE tenant_id=? AND owner_user_id=? AND command_key=?',
          [actor.tenantId, actor.userId, input.commandKey]
        )
      ).rows[0];
      if (prior) {
        if (prior.digest !== digest)
          throw new ProjectError('project_conflict', '这次添加请求的内容已变化。');
        const r = (
          await this.db.query('SELECT * FROM project_materials WHERE id=? AND project_id=?', [
            String(prior.material_id),
            id
          ])
        ).rows[0];
        if (!r) throw new ProjectError('project_denied', '资料不可访问。');
        return this.view(actor, r);
      }
      const doc = await resolve(input.documentId);
      if (!doc || !Number.isInteger(doc.version) || doc.version < 1)
        throw new ProjectError('project_denied', '资料不可读或不存在。');
      const existing = (
        await this.db.query(
          'SELECT id FROM project_materials WHERE tenant_id=? AND project_id=? AND document_id=?',
          [actor.tenantId, id, input.documentId]
        )
      ).rows[0];
      const materialId = existing ? String(existing.id) : newEntityId();
      const results = await this.db.transaction([
        guard,
        {
          sql: `INSERT INTO project_materials VALUES(?,?,?,?,?,?,?,?,?,?,NULL) ON CONFLICT(tenant_id,project_id,document_id) DO UPDATE SET pinned_version=excluded.pinned_version,pinned_digest=excluded.pinned_digest,format=excluded.format,title=excluded.title,added_by=excluded.added_by,added_at=excluded.added_at,removed_at=NULL RETURNING *`,
          params: [
            materialId,
            actor.tenantId,
            id,
            input.documentId,
            doc.version,
            doc.digest,
            doc.format,
            (doc.sourceName || input.documentId).slice(0, 300),
            actor.userId,
            Date.now()
          ],
          expectRows: 1
        },
        {
          sql: 'INSERT INTO project_material_commands VALUES(?,?,?,?,?)',
          params: [actor.tenantId, actor.userId, input.commandKey, digest, materialId]
        }
      ]);
      return this.view(actor, results[1]!.rows[0]!);
    });
  }
  async remove(actor: ProjectActor, id: string, materialId: string) {
    const guard = await this.files.guard(actor, id, false);
    await this.db.transaction([
      guard,
      {
        sql: 'UPDATE project_materials SET removed_at=coalesce(removed_at,?) WHERE tenant_id=? AND project_id=? AND id=? RETURNING id',
        params: [Date.now(), actor.tenantId, id, materialId],
        expectRows: 1
      }
    ]);
  }
  async forRead(actor: ProjectActor, sessionId: string, materialId: string) {
    const project = await this.files.target(actor, sessionId);
    const r = (
      await this.db.query(
        'SELECT * FROM project_materials WHERE id=? AND project_id=? AND tenant_id=?',
        [materialId, project.projectId, actor.tenantId]
      )
    ).rows[0];
    if (!r) return null;
    if (r.removed_at !== null) return { unavailable: 'material_removed' as const };
    return {
      project: { id: project.projectId, lifecycle: project.lifecycle },
      material: {
        id: materialId,
        documentId: String(r.document_id),
        pinnedVersion: Number(r.pinned_version),
        pinnedDigest: String(r.pinned_digest),
        format: String(r.format),
        title: String(r.title)
      }
    };
  }
}
