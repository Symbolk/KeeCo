import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunStore } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import { expect, it } from 'vitest';
import { initializeLocalWriteEvidence } from '../packages/plugins/dist/modules/project-files/local-write-evidence.js';

const first = `CREATE TABLE local_folder_write_evidence (
      run_id TEXT NOT NULL, call_id TEXT NOT NULL, attempt_id TEXT NOT NULL,
      runtime_session_id TEXT NOT NULL, binding_digest TEXT NOT NULL,
      original_fence TEXT NOT NULL, original_generation INTEGER NOT NULL,
      evidence TEXT NOT NULL, file_result TEXT, PRIMARY KEY(run_id,call_id))`;

it.each(['first', 'active', 'reviewed', 'constrained'])(
  'preserves the %s applied v1 file evidence and its original checksum on restart',
  async (shape) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-folder-write-migration-'));
    const path = join(root, 'owner.sqlite');
    let db = await SqliteDatabase.open(path);
    try {
      await SqliteRunStore.open(db);
      const runId = newEntityId(),
        callId = 'tool:' + newEntityId(),
        attemptId = newEntityId(),
        runtime = newEntityId();
      const originalFence = 'original',
        now = new Date().toISOString();
      await db.query(
        `INSERT INTO agent_call_correlations
      (run_id,call_id,attempt_id,kind,provider_or_tool,dispatch_state,writer_fence,intent_recorded_at)
      VALUES(?,?,?,'tool','project.files.write','in-flight',?,?)`,
        [runId, callId, attemptId, originalFence, now]
      );
      let sql = first;
      if (shape !== 'first')
        sql = sql.replace(
          'original_generation INTEGER',
          'active_fence TEXT NOT NULL, original_generation INTEGER'
        );
      if (shape === 'reviewed' || shape === 'constrained')
        sql = sql.replace('file_result TEXT', 'reviewed_inputs TEXT, file_result TEXT');
      if (shape === 'constrained')
        sql = sql.replace(
          'PRIMARY KEY(run_id,call_id))',
          `PRIMARY KEY(run_id,call_id),
      FOREIGN KEY(run_id,call_id) REFERENCES agent_call_correlations(run_id,call_id) ON DELETE CASCADE)`
        );
      const domain = 'local-folder-write-evidence';
      await db.migrate(domain, 1, [{ sql }]);
      const checksum = async () =>
        (
          await db.query(
            'SELECT checksum FROM keeco_domain_migrations WHERE domain=? AND version=1',
            [domain]
          )
        ).rows[0]!.checksum;
      const before = await checksum();
      const reviewed = shape === 'reviewed' || shape === 'constrained';
      const values = [
        runId,
        callId,
        attemptId,
        runtime,
        'digest',
        originalFence,
        ...(shape === 'first' ? [] : ['adopted']),
        1,
        '{"retained":true}',
        ...(reviewed ? ['["original input"]'] : []),
        '{"version":2}'
      ];
      await db.query(
        'INSERT INTO local_folder_write_evidence VALUES (' + values.map(() => '?').join(',') + ')',
        values
      );
      for (let restart = 0; restart < 2; restart++) {
        await db.close();
        db = await SqliteDatabase.open(path);
        await initializeLocalWriteEvidence(db);
        expect(await checksum()).toBe(before);
        expect((await db.query('SELECT * FROM local_folder_write_evidence')).rows).toEqual([
          {
            run_id: runId,
            call_id: callId,
            attempt_id: attemptId,
            runtime_session_id: runtime,
            binding_digest: 'digest',
            original_fence: originalFence,
            active_fence: shape === 'first' ? originalFence : 'adopted',
            original_generation: 1,
            evidence: '{"retained":true}',
            reviewed_inputs: reviewed ? '["original input"]' : null,
            file_result: '{"version":2}'
          }
        ]);
      }
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
