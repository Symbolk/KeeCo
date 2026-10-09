import type { Pool } from 'pg';
import {
  readWorkingCheckpoint,
  assertWorkingCheckpointScope,
  assertWorkingCheckpointRevision,
  type WorkingCheckpointStore,
  type WorkingCheckpointScope,
  type WorkingStateCheckpoint,
  type WorkingCheckpointWrite
} from '../working-checkpoint.js';

export class PgWorkingCheckpointStore implements WorkingCheckpointStore {
  constructor(private readonly pool: Pool) {}
  async load(scope: WorkingCheckpointScope, runId: string) {
    const result = await this.pool.query<{ revision: number; data: unknown }>(
      `SELECT c.revision,c.data FROM agent_working_checkpoints c JOIN agent_runs r ON r.id=c.run_id
       WHERE c.run_id=$1 AND c.tenant_id=$2 AND c.workspace_id=$3 AND r.tenant_id=$2 AND r.workspace_id=$3`,
      [runId, scope.tenantId, scope.workspaceId]
    );
    const row = result.rows[0];
    if (!row || row.data === null) return null;
    const checkpoint = readWorkingCheckpoint(row.data);
    assertWorkingCheckpointScope(scope, checkpoint);
    if (checkpoint.runId !== runId) throw new Error('working_checkpoint_scope_denied');
    return { revision: row.revision, checkpoint };
  }
  async save(
    scope: WorkingCheckpointScope,
    value: WorkingStateCheckpoint,
    expectedRevision: number
  ): Promise<WorkingCheckpointWrite> {
    const checkpoint = readWorkingCheckpoint(value);
    assertWorkingCheckpointScope(scope, checkpoint);
    assertWorkingCheckpointRevision(expectedRevision);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Do not hold an execution-row lock while waiting on the derived head: personal
      // cleanup deletes children before parents. The FK closes the source-delete race.
      if (
        !(
          await client.query(
            'SELECT 1 FROM agent_runs WHERE id=$1 AND tenant_id=$2 AND workspace_id=$3',
            [checkpoint.runId, scope.tenantId, scope.workspaceId]
          )
        ).rowCount
      )
        throw new Error('working_checkpoint_source_missing');
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('working-checkpoint:' || $1,0))",
        [checkpoint.runId]
      );
      const current = (
        await client.query<{ revision: number; data: unknown }>(
          'SELECT revision,data FROM agent_working_checkpoints WHERE run_id=$1 FOR UPDATE',
          [checkpoint.runId]
        )
      ).rows[0];
      if (current && current.data !== null) {
        const saved = readWorkingCheckpoint(current.data);
        assertWorkingCheckpointScope(scope, saved);
        if (saved.digest === checkpoint.digest) {
          await client.query('COMMIT');
          return { outcome: 'replayed', record: { revision: current.revision, checkpoint: saved } };
        }
      }
      if ((current && current.data !== null ? current.revision : 0) !== expectedRevision) {
        await client.query('ROLLBACK');
        return { outcome: 'conflict' };
      }
      const revision = (current?.revision ?? 0) + 1;
      await client.query(
        `INSERT INTO agent_working_checkpoints(run_id,tenant_id,workspace_id,revision,data)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT(run_id) DO UPDATE SET revision=excluded.revision,data=excluded.data,updated_at=now()`,
        [checkpoint.runId, scope.tenantId, scope.workspaceId, revision, checkpoint]
      );
      await client.query('COMMIT');
      return { outcome: 'written', record: { revision, checkpoint } };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  async remove(scope: WorkingCheckpointScope, runId: string, expectedRevision: number) {
    assertWorkingCheckpointRevision(expectedRevision);
    const result = await this.pool.query(
      `UPDATE agent_working_checkpoints c SET data=NULL,revision=c.revision+1,updated_at=now() FROM agent_runs r
      WHERE c.run_id=$1 AND c.tenant_id=$2 AND c.workspace_id=$3 AND c.revision=$4 AND c.data IS NOT NULL AND r.id=c.run_id AND r.tenant_id=$2 AND r.workspace_id=$3`,
      [runId, scope.tenantId, scope.workspaceId, expectedRevision]
    );
    return Boolean(result.rowCount);
  }
}
