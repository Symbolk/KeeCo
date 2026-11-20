import type { Pool } from 'pg';
import {
  projectExecutionQuerySchema,
  type ProjectExecutionRecord,
  type ProjectExecutionQuery
} from '@keeco/contracts';
import { ProjectError, readOwnedProject, type ProjectActor } from './projects-pg.js';

/** Written only while the execution owner holds the project workspace lock. */
export class PgProjectExecutions {
  constructor(private readonly db: Pick<Pool, 'query'>) {}
  async assertAccess(actor: ProjectActor, projectId: string) {
    if (!(await readOwnedProject(this.db, actor, projectId)))
      throw new ProjectError('project_denied', '项目不存在或不可访问。');
  }
  async begin(
    actor: ProjectActor,
    record: ProjectExecutionRecord,
    requestDigest: string,
    identity?: { runId: string; callId: string }
  ) {
    await this.assertAccess(actor, record.projectId);
    const inserted = await this.db.query(
      `INSERT INTO project_command_executions(id,tenant_id,project_id,session_id,run_id,call_id,request_digest,record)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(run_id,call_id) DO NOTHING RETURNING id`,
      [
        record.id,
        actor.tenantId,
        record.projectId,
        record.sessionId,
        identity?.runId ?? null,
        identity?.callId ?? null,
        requestDigest,
        JSON.stringify(record)
      ]
    );
    if (inserted.rows.length) return { created: true, record };
    const previous = (
      await this.db.query<{
        tenant_id: string;
        project_id: string;
        session_id: string;
        request_digest: string;
        record: ProjectExecutionRecord;
      }>(
        'SELECT tenant_id,project_id,session_id,request_digest,record FROM project_command_executions WHERE run_id=$1 AND call_id=$2',
        [identity!.runId, identity!.callId]
      )
    ).rows[0];
    if (
      !previous ||
      previous.tenant_id !== actor.tenantId ||
      previous.project_id !== record.projectId ||
      previous.session_id !== record.sessionId ||
      previous.request_digest !== requestDigest
    )
      throw new Error('execution_invocation_conflict');
    return { created: false, record: previous.record };
  }
  /** No command can still be live: caller owns the workspace lock and has reaped its containers. */
  async interrupt(actor: ProjectActor, projectId: string) {
    await this.assertAccess(actor, projectId);
    await this.db.query(
      `UPDATE project_command_executions SET record=record || $3::jsonb
       WHERE tenant_id=$1 AND project_id=$2 AND record->>'status'='running'`,
      [
        actor.tenantId,
        projectId,
        JSON.stringify({
          status: 'interrupted',
          completedAt: new Date().toISOString(),
          error: '执行宿主已停止，最终回执未确认；未自动重放。'
        })
      ]
    );
  }
  async finish(actor: ProjectActor, record: ProjectExecutionRecord) {
    await this.assertAccess(actor, record.projectId);
    const saved = await this.db.query(
      `UPDATE project_command_executions SET record=$4 WHERE tenant_id=$1 AND project_id=$2 AND id=$3 AND record->>'status'='running' RETURNING id`,
      [actor.tenantId, record.projectId, record.id, JSON.stringify(record)]
    );
    if (saved.rows.length !== 1) throw new Error('project_execution_receipt_changed');
  }
  async list(actor: ProjectActor, projectId: string, input: ProjectExecutionQuery = {}) {
    const query = projectExecutionQuerySchema.parse(input);
    await this.assertAccess(actor, projectId);
    const rows = await this.db.query<{ record: ProjectExecutionRecord }>(
      `SELECT record FROM project_command_executions WHERE tenant_id=$1 AND project_id=$2
       ${query.executionId ? 'AND id=$3' : query.before ? 'AND id<$3' : ''}
       ORDER BY id DESC LIMIT 21`,
      [
        actor.tenantId,
        projectId,
        ...(query.executionId || query.before ? [query.executionId ?? query.before] : [])
      ]
    );
    const executions = rows.rows.slice(0, 20).map((row) => row.record);
    return { executions, nextCursor: rows.rows.length > 20 ? executions.at(-1)!.id : null };
  }
}
