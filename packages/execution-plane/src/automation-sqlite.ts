import type { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { ExecutionBinding, RunRecord } from '@keeco/agent-runtime';
import type { AutomationWork } from '@keeco/automation';
import {
  automationTriggerKind,
  type AutomationExecutionRecord,
  type AutomationExecutionRecords
} from './automation.js';

export class SqliteAutomationExecutionRecords implements AutomationExecutionRecords {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('automation-executions', 1, [
      {
        sql: 'CREATE TABLE automation_executions(occurrence_id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,record TEXT NOT NULL)'
      }
    ]);
    return new SqliteAutomationExecutionRecords(db);
  }
  async get(tenantId: string, occurrenceId: string): Promise<AutomationExecutionRecord | null> {
    const row = (
      await this.db.query(
        'SELECT record FROM automation_executions WHERE occurrence_id=? AND tenant_id=?',
        [occurrenceId, tenantId]
      )
    ).rows[0];
    return row ? (JSON.parse(String(row.record)) as AutomationExecutionRecord) : null;
  }
  async record(
    work: AutomationWork,
    run: RunRecord,
    agent: NonNullable<ExecutionBinding['agent']>
  ): Promise<string> {
    return this.db.coordinate(`automation-execution:${work.run.id}`, async () => {
      const current = await this.get(run.tenantId, work.run.id);
      if (current) {
        if (
          current.ownerUserId !== work.run.ownerUserId ||
          current.nativeRunId !== run.id ||
          current.workspaceId !== run.workspaceId
        )
          throw new Error('Automation execution identity conflict');
        return current.id;
      }
      const record = {
        id: newEntityId(),
        tenantId: run.tenantId,
        ownerUserId: work.run.ownerUserId,
        nativeRunId: run.id,
        workspaceId: run.workspaceId,
        agent,
        triggerId: work.run.taskId,
        triggerKind: automationTriggerKind(work.input.source),
        createdAt: run.createdAt
      };
      await this.db.transaction([
        {
          sql: 'INSERT INTO automation_executions VALUES(?,?,?)',
          params: [work.run.id, run.tenantId, JSON.stringify(record)]
        }
      ]);
      return record.id;
    });
  }
}
