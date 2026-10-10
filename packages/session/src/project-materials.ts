import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { ProjectContextSnapshot, ProjectMaterialView } from '@keeco/contracts';
import {
  ProjectError,
  personalProjectAccount,
  projectsReady,
  readPersonalProject,
  type ProjectActor
} from './projects-pg.js';

type Query = Pick<Pool, 'query'>;

/** Document facts resolved through the caller's document authority; never client input. */
export interface ProjectMaterialDocument {
  version: number;
  digest: string;
  format: string;
  sourceName: string;
}

type MaterialRow = {
  id: string;
  project_id: string;
  kind: 'document';
  document_id: string;
  pinned_version: number;
  pinned_digest: string;
  format: string;
  title: string;
  added_at: Date;
  removed_at: Date | null;
  head_version: number | string | null;
};

/** Current document head for each material, scoped to the project owner. */
const HEAD_JOIN = `LEFT JOIN LATERAL (
  SELECT dr.version FROM document_revisions dr
  JOIN projects po ON po.id=pm.project_id AND po.tenant_id=pm.tenant_id
  WHERE dr.tenant_id=pm.tenant_id AND dr.document_id=pm.document_id
    AND dr.owner_user_id=po.owner_user_id
  ORDER BY dr.version DESC LIMIT 1
) head ON true`;

function materialView(row: MaterialRow): ProjectMaterialView {
  const current = row.head_version === null ? null : Number(row.head_version);
  const pinned = Number(row.pinned_version);
  return {
    id: row.id,
    projectId: row.project_id,
    kind: 'document',
    documentId: row.document_id,
    title: row.title,
    format: row.format,
    pinnedVersion: pinned,
    pinnedDigest: row.pinned_digest,
    lifecycle: row.removed_at ? 'removed' : 'active',
    source: current === null ? 'missing' : current > pinned ? 'revised' : 'current',
    currentVersion: current,
    addedAt: row.added_at.toISOString(),
    removedAt: row.removed_at?.toISOString() ?? null
  };
}

async function materialsReady(db: Query): Promise<boolean> {
  const result = await db.query<{ ready: boolean }>(
    "SELECT to_regclass('project_materials') IS NOT NULL AS ready"
  );
  return result.rows[0]?.ready === true;
}

/**
 * The bounded project context: description plus a material INDEX. Bodies are
 * never inlined here — the model reads them on demand through the project
 * tools, which recheck ownership and source state at call time.
 */
export async function projectContextSnapshot(
  db: Query,
  actor: ProjectActor,
  sessionId: string
): Promise<ProjectContextSnapshot | null> {
  const link = await db.query<{ project_id: string }>(
    'SELECT project_id FROM project_sessions WHERE session_id=$1 AND tenant_id=$2',
    [sessionId, actor.tenantId]
  );
  const projectId = link.rows[0]?.project_id;
  if (!projectId) return null;
  const account = await personalProjectAccount(db, actor);
  if (!account) return null;
  const project = await db.query<{
    id: string;
    name: string;
    description: string;
    lifecycle: 'active' | 'archived';
  }>(
    'SELECT id,name,description,lifecycle FROM projects WHERE tenant_id=$1 AND id=$2 AND owner_user_id=$3 AND owner_account_id=$4',
    [actor.tenantId, projectId, actor.userId, account]
  );
  if (!project.rows[0]) return null;
  const row = project.rows[0];
  const materials: ProjectContextSnapshot['materials'] = (await materialsReady(db))
    ? (
        await db.query<{
          id: string;
          kind: 'document';
          title: string;
          format: string;
          pinned_version: number;
          head_version: number | string | null;
        }>(
          `SELECT pm.id,pm.kind,pm.title,pm.format,pm.pinned_version,head.version AS head_version
           FROM project_materials pm ${HEAD_JOIN}
           WHERE pm.tenant_id=$1 AND pm.project_id=$2 AND pm.removed_at IS NULL
           ORDER BY pm.added_at DESC,pm.id LIMIT 100`,
          [actor.tenantId, row.id]
        )
      ).rows.map((material) => ({
        id: material.id,
        kind: material.kind,
        title: material.title,
        format: material.format,
        pinnedVersion: Number(material.pinned_version),
        source:
          material.head_version === null
            ? 'missing'
            : Number(material.head_version) > Number(material.pinned_version)
              ? 'revised'
              : 'current'
      }))
    : [];
  return {
    format: 'keeco.project-context.v1',
    projectId: row.id,
    name: row.name,
    description: row.description,
    lifecycle: row.lifecycle,
    materials
  };
}

/** Resolves the material a run may read: session → owned project → active material. */
export async function projectMaterialForRead(
  db: Query,
  actor: ProjectActor,
  sessionId: string,
  materialId: string
): Promise<
  | {
      project: { id: string; lifecycle: 'active' | 'archived' };
      material: {
        id: string;
        documentId: string;
        pinnedVersion: number;
        pinnedDigest: string;
        format: string;
        title: string;
      };
    }
  | { unavailable: 'projects_unavailable' | 'material_removed' }
  | null
> {
  if (!(await projectsReady(db)) || !(await materialsReady(db)))
    return { unavailable: 'projects_unavailable' };
  const account = await personalProjectAccount(db, actor);
  if (!account) return null;
  const result = await db.query<{
    id: string;
    document_id: string;
    pinned_version: number;
    pinned_digest: string;
    format: string;
    title: string;
    removed_at: Date | null;
    project_id: string;
    project_lifecycle: 'active' | 'archived';
  }>(
    `SELECT pm.id,pm.document_id,pm.pinned_version,pm.pinned_digest,pm.format,pm.title,
       pm.removed_at,pm.project_id,p.lifecycle AS project_lifecycle
     FROM project_materials pm
     JOIN project_sessions ps ON ps.tenant_id=pm.tenant_id AND ps.project_id=pm.project_id
     JOIN projects p ON p.id=pm.project_id AND p.tenant_id=pm.tenant_id
     WHERE pm.tenant_id=$1 AND pm.id=$4 AND ps.session_id=$2
       AND p.owner_user_id=$3 AND p.owner_account_id=$5`,
    [actor.tenantId, sessionId, actor.userId, materialId, account]
  );
  const row = result.rows[0];
  if (!row) return null;
  if (row.removed_at) return { unavailable: 'material_removed' };
  return {
    project: { id: row.project_id, lifecycle: row.project_lifecycle },
    material: {
      id: row.id,
      documentId: row.document_id,
      pinnedVersion: Number(row.pinned_version),
      pinnedDigest: row.pinned_digest,
      format: row.format,
      title: row.title
    }
  };
}

/** Excerpt window around the first case-insensitive match, honestly bounded. */
function excerptOf(text: string, query: string): string {
  if (!text) return '';
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return text.slice(0, 280);
  const start = Math.max(0, at - 80);
  return (start > 0 ? '…' : '') + text.slice(start, start + 360);
}

const likeEscaped = (value: string) =>
  value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');

/**
 * On-demand retrieval across the project's other sessions. Only the project
 * owner's own sessions are searched; each hit carries locatable ids, never a
 * merged "project memory".
 */
export async function searchProjectSessions(
  db: Query,
  actor: ProjectActor,
  sessionId: string,
  query: string,
  limit = 10
): Promise<
  | {
      project: { id: string; name: string };
      hits: {
        sessionId: string;
        sessionTitle: string;
        itemId: string;
        kind: string;
        excerpt: string;
        updatedAt: string;
      }[];
    }
  | { unavailable: 'projects_unavailable' }
  | null
> {
  if (!(await projectsReady(db))) return { unavailable: 'projects_unavailable' };
  const account = await personalProjectAccount(db, actor);
  if (!account) return null;
  const link = await db.query<{ project_id: string }>(
    'SELECT project_id FROM project_sessions WHERE session_id=$1 AND tenant_id=$2',
    [sessionId, actor.tenantId]
  );
  const projectId = link.rows[0]?.project_id;
  if (!projectId) return null;
  const project = await db.query<{ id: string; name: string }>(
    'SELECT id,name FROM projects WHERE tenant_id=$1 AND id=$2 AND owner_user_id=$3 AND owner_account_id=$4',
    [actor.tenantId, projectId, actor.userId, account]
  );
  if (!project.rows[0]) return null;
  const like = likeEscaped(query);
  const result = await db.query<{
    session_id: string;
    title: string;
    item_id: string;
    kind: string;
    detail: string | null;
    updated_at: Date;
  }>(
    `SELECT s.id AS session_id,s.title,i.id AS item_id,i.kind,i.payload->>'detail' AS detail,i.updated_at
     FROM project_sessions ps
     JOIN sessions s ON s.id=ps.session_id AND s.tenant_id=ps.tenant_id
     JOIN session_items i ON i.session_id=s.id AND i.tenant_id=s.tenant_id
     WHERE ps.tenant_id=$1 AND ps.project_id=$2 AND ps.session_id<>$3
       AND s.lifecycle<>'tombstoned' AND s.owner_type='human' AND s.owner_id=$4
       AND i.kind IN ('user_message','agent_message') AND i.audience='members'
       AND i.payload->>'detail' ILIKE '%' || $5 || '%' ESCAPE '\\'
     ORDER BY s.updated_at DESC,i.through_seq DESC
     LIMIT $6`,
    [actor.tenantId, projectId, sessionId, actor.userId, like, Math.min(Math.max(limit, 1), 20)]
  );
  return {
    project: project.rows[0],
    hits: result.rows.map((row) => ({
      sessionId: row.session_id,
      sessionTitle: row.title,
      itemId: row.item_id,
      kind: row.kind,
      excerpt: excerptOf(row.detail ?? '', query),
      updatedAt: row.updated_at.toISOString()
    }))
  };
}

export class PgProjectMaterials {
  constructor(private readonly pool: Pool) {}

  async list(actor: ProjectActor, projectId: string): Promise<ProjectMaterialView[]> {
    if (!(await materialsReady(this.pool)))
      throw new ProjectError('project_unavailable', '项目资料等待服务更新。');
    await this.requireProject(actor, projectId);
    const result = await this.pool.query<MaterialRow>(
      `SELECT pm.*,head.version AS head_version FROM project_materials pm ${HEAD_JOIN}
       WHERE pm.tenant_id=$1 AND pm.project_id=$2
       ORDER BY pm.removed_at NULLS FIRST,pm.added_at DESC,pm.id LIMIT 200`,
      [actor.tenantId, projectId]
    );
    return result.rows.map(materialView);
  }

  async add(
    actor: ProjectActor,
    projectId: string,
    input: { documentId: string; commandKey: string },
    resolveDocument: (documentId: string) => Promise<ProjectMaterialDocument | null>
  ): Promise<ProjectMaterialView> {
    return this.transaction(async (db) => {
      if (!(await materialsReady(db)))
        throw new ProjectError('project_unavailable', '项目资料等待服务更新。');
      const project = await readPersonalProject(db, actor, projectId, true);
      if (!project) throw new ProjectError('project_denied', '项目不存在或不可访问。');
      if (project.lifecycle !== 'active')
        throw new ProjectError('project_denied', '项目已归档，恢复后再添加资料。');
      const digest = createHash('sha256')
        .update(JSON.stringify([projectId, input.documentId]))
        .digest('hex');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        JSON.stringify([actor, input.commandKey])
      ]);
      const prior = await db.query<{ digest: string; material_id: string }>(
        'SELECT digest,material_id FROM project_material_commands WHERE tenant_id=$1 AND owner_user_id=$2 AND command_key=$3',
        [actor.tenantId, actor.userId, input.commandKey]
      );
      if (prior.rows[0]) {
        if (prior.rows[0].digest !== digest)
          throw new ProjectError('project_conflict', '这次添加请求的内容已变化。');
        const existing = await this.materialRow(db, actor.tenantId, prior.rows[0].material_id);
        if (!existing) throw new ProjectError('project_denied', '资料不可访问。');
        return materialView(existing);
      }
      const document = await resolveDocument(input.documentId);
      if (!document || !Number.isInteger(document.version) || document.version < 1)
        throw new ProjectError('project_denied', '资料不可读或不存在。');
      const title = (document.sourceName || input.documentId).slice(0, 300);
      const id = newEntityId();
      const inserted = await db.query<MaterialRow>(
        `INSERT INTO project_materials(id,tenant_id,project_id,kind,document_id,pinned_version,pinned_digest,format,title,added_by)
         VALUES ($1,$2,$3,'document',$4,$5,$6,$7,$8,$9)
         ON CONFLICT(tenant_id,project_id,document_id) DO UPDATE SET
           pinned_version=EXCLUDED.pinned_version,pinned_digest=EXCLUDED.pinned_digest,
           format=EXCLUDED.format,title=EXCLUDED.title,added_by=EXCLUDED.added_by,
           added_at=now(),removed_at=NULL
         RETURNING *`,
        [
          id,
          actor.tenantId,
          projectId,
          input.documentId,
          document.version,
          document.digest,
          document.format,
          title,
          actor.userId
        ]
      );
      const materialId = inserted.rows[0]!.id;
      await db.query(
        'INSERT INTO project_material_commands(tenant_id,owner_user_id,command_key,digest,material_id) VALUES ($1,$2,$3,$4,$5)',
        [actor.tenantId, actor.userId, input.commandKey, digest, materialId]
      );
      const row = await this.materialRow(db, actor.tenantId, materialId);
      if (!row) throw new ProjectError('project_denied', '资料不可访问。');
      return materialView(row);
    });
  }

  async remove(actor: ProjectActor, projectId: string, materialId: string): Promise<void> {
    await this.transaction(async (db) => {
      if (!(await materialsReady(db)))
        throw new ProjectError('project_unavailable', '项目资料等待服务更新。');
      const project = await readPersonalProject(db, actor, projectId);
      if (!project) throw new ProjectError('project_denied', '项目不存在或不可访问。');
      const removed = await db.query(
        `UPDATE project_materials SET removed_at=now()
         WHERE tenant_id=$1 AND project_id=$2 AND id=$3 AND removed_at IS NULL`,
        [actor.tenantId, projectId, materialId]
      );
      if (!removed.rowCount) {
        const existing = await db.query(
          'SELECT 1 FROM project_materials WHERE tenant_id=$1 AND project_id=$2 AND id=$3',
          [actor.tenantId, projectId, materialId]
        );
        if (!existing.rows[0]) throw new ProjectError('project_denied', '资料不存在。');
      }
    });
  }

  private async requireProject(actor: ProjectActor, projectId: string) {
    const project = await readPersonalProject(this.pool, actor, projectId);
    if (!project) throw new ProjectError('project_denied', '项目不存在或不可访问。');
  }

  private async materialRow(db: Query, tenantId: string, materialId: string) {
    const result = await db.query<MaterialRow>(
      `SELECT pm.*,head.version AS head_version FROM project_materials pm ${HEAD_JOIN}
       WHERE pm.tenant_id=$1 AND pm.id=$2`,
      [tenantId, materialId]
    );
    return result.rows[0] ?? null;
  }

  private async transaction<T>(work: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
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
