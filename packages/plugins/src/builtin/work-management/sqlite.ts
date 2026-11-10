import type { SessionSqliteDatabase, ProjectActor } from '@keeco/session';
import type { WorkManagementReader } from './service.js';

/** Read projections over the existing local owners; never a second session store. */
export class SqliteWorkManagementReader implements WorkManagementReader {
  constructor(private readonly db: SessionSqliteDatabase) {}
  async projectOwner(id: string) {
    const r = (await this.db.query('SELECT tenant_id,owner_user_id FROM projects WHERE id=?', [id]))
      .rows[0];
    return r
      ? { tenant_id: String(r.tenant_id), owner_user_id: String(r.owner_user_id) }
      : undefined;
  }
  async sessionScope(id: string) {
    const r = (await this.db.query('SELECT tenant_id FROM sessions WHERE id=?', [id])).rows[0];
    return r ? { tenant_id: String(r.tenant_id) } : undefined;
  }
  async searchProjects(
    actors: ProjectActor[],
    lifecycle: string,
    query: string,
    limit: number,
    offset: number
  ) {
    return (
      await this.db.query(
        `SELECT p.id FROM projects p JOIN json_each(?) a ON p.tenant_id=json_extract(a.value,'$.tenantId') AND p.owner_user_id=json_extract(a.value,'$.userId')
      WHERE (?='all' OR p.lifecycle=?) AND (?='' OR instr(lower(p.name||' '||p.description),lower(?))>0)
      ORDER BY p.updated_at DESC,p.id LIMIT ? OFFSET ?`,
        [JSON.stringify(actors), lifecycle, lifecycle, query, query, limit, offset]
      )
    ).rows.map((r) => ({ id: String(r.id) }));
  }
  async searchSessions(
    actors: ProjectActor[],
    lifecycle: string,
    query: string,
    projectId: string | null,
    limit: number,
    offset: number
  ) {
    return (
      await this.db.query(
        `SELECT DISTINCT s.id,s.updated_at FROM sessions s JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id
      JOIN json_each(?) a ON m.tenant_id=json_extract(a.value,'$.tenantId') AND m.principal_id=json_extract(a.value,'$.userId')
      WHERE m.principal_type='human' AND m.status='active' AND s.lifecycle<>'tombstoned' AND (?='all' OR s.lifecycle=?)
      AND (?='' OR instr(lower(s.title),lower(?))>0)
      AND (? IS NULL OR EXISTS(SELECT 1 FROM project_sessions ps WHERE ps.session_id=s.id AND ps.tenant_id=s.tenant_id AND ps.project_id=?))
      ORDER BY s.updated_at DESC,s.id LIMIT ? OFFSET ?`,
        [
          JSON.stringify(actors),
          lifecycle,
          lifecycle,
          query,
          query,
          projectId,
          projectId,
          limit,
          offset
        ]
      )
    ).rows.map((r) => ({ id: String(r.id) }));
  }
  async latestRun(tenantId: string, sessionId: string, fromSeq: number) {
    const r = (
      await this.db.query(
        `SELECT id,status,updated_at FROM agent_runs WHERE tenant_id=? AND session_id=? AND run_role<>'child'
      AND (?=0 OR CAST(json_extract(input,'$.sessionContext.sourceInputSeq') AS INTEGER)>=?) ORDER BY created_at DESC,id DESC LIMIT 1`,
        [tenantId, sessionId, fromSeq, fromSeq]
      )
    ).rows[0];
    return r
      ? { id: String(r.id), status: String(r.status), updated_at: new Date(String(r.updated_at)) }
      : undefined;
  }
}
