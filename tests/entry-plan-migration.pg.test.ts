import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';
import { AgentRunService, InMemoryRunStore } from '@keeco/agent-runtime';
import {
  CollaborationService,
  PgCollaborationStore,
  entryPlanDigest,
  contextSnapshot
} from './helpers/retired-collaboration/index.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;

describePg('entry plan request migration', () => {
  it('preserves old content, run snapshots and confirmation receipts without inventing request evidence', async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('integration database required');
    const directory = await mkdtemp(join(tmpdir(), 'entry-plan-upgrade-'));
    const schema = `entry_upgrade_${randomBytes(8).toString('hex')}`;
    const pool = createPool(boundedTestDatabase(config.database, schema), () => {});
    try {
      for (const name of await readdir('migrations')) {
        if (/^\d{4}_.*\.sql$/.test(name) && name < '0099')
          await cp(join('migrations', name), join(directory, name));
      }
      await migrate(pool, directory, schema);
      const store = new PgCollaborationStore(pool);
      const scope = { tenantId: 'tenant-a', workspaceId: 'ws-a' };
      const now = new Date('2020-01-01T00:00:00Z');
      // Seed the historical schema directly. Today's store also writes
      // session_id (0166), which must not exist before this migration.
      await pool.query(
        `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
         VALUES ('col-legacy', 'tenant-a', 'ws-a', 'group', 'general', 'Historical', $1, $1)`,
        [now]
      );
      await pool.query(
        `INSERT INTO collaboration_participants (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, created_at, updated_at)
         VALUES ('prt-legacy-owner', 'col-legacy', 'human', 'owner', 'owner', 'collaboration', 'active', 'owner', $1, $1)`,
        [now]
      );
      const content = { goal: 'historical goal', participants: [] };
      const digest = entryPlanDigest('plan-legacy', 1, content);
      // Write the old schema directly; the current store requires migration 0101.
      await pool.query(
        `INSERT INTO collaboration_runs(id, collaboration_id, tenant_id, workspace_id, request_key, request_digest, status, attempt_count, max_attempts, prompt, version, created_at, updated_at, context_snapshot)
        VALUES ('run-legacy', 'col-legacy', 'tenant-a', 'ws-a', 'plan-confirm:plan-legacy:r1', 'historical-run-digest', 'received', 0, 2, 'historical goal', 0, $1, $1, $2)`,
        [now, contextSnapshot([])]
      );
      await pool.query(
        `INSERT INTO collaboration_entry_plans(plan_id,plan_revision,digest,collaboration_id,tenant_id,workspace_id,request_key,content,created_at,confirmed_run_id,confirmed_at)
        VALUES ('plan-legacy',1,$1,'col-legacy','tenant-a','ws-a','old-request',$2,$3,'run-legacy',$3)`,
        [digest, content, now]
      );
      const beforePlan = (await pool.query('SELECT * FROM collaboration_entry_plans')).rows[0];
      const beforeRun = (await pool.query('SELECT * FROM collaboration_runs')).rows[0];
      await migrate(pool, resolve('migrations'), schema, {
        // Verify request-evidence migration while historical projections still
        // exist. Current forward retirement has its own full-schema coverage.
        throughVersion: '0202',
        allowUuidV7DataRewrite: true,
        // The head now also crosses the 0154 identity-rename cutover.
        allowRuntimeIdentityRename: true
      });
      expect((await pool.query('SELECT * FROM collaboration_entry_plans')).rows[0]).toEqual({
        ...beforePlan,
        request_digest: null
      });
      expect((await pool.query('SELECT * FROM collaboration_runs')).rows[0]).toEqual({
        ...beforeRun,
        model_selection: null,
        runtime_mode: null
      });
      const ledger = new InMemoryRunStore();
      const runs = new AgentRunService({
        store: ledger,
        targets: [],
        scope,
        authority: 'migration-test',
        workerId: 'worker'
      });
      const service = new CollaborationService({ store, runs, runLedger: ledger, scope });
      const ref = { planId: 'plan-legacy', planRevision: 1, digest };
      expect(await service.confirmPlan('col-legacy', ref)).toMatchObject({
        outcome: 'confirmed',
        created: false,
        run: { id: 'run-legacy' }
      });
      expect(await ledger.listRuns(scope, { limit: 10 })).toEqual([]);
      expect(
        await service.draftPlan({
          collaborationId: 'col-legacy',
          requestKey: 'old-request',
          goal: 'historical goal'
        })
      ).toMatchObject({ outcome: 'rejected', reason: 'plan-request-conflict' });
      expect(
        await service.draftPlan({
          collaborationId: 'col-legacy',
          requestKey: 'new-request',
          goal: 'revised goal',
          expected: ref
        })
      ).toMatchObject({ outcome: 'drafted', created: true, plan: { planRevision: 2 } });
    } finally {
      try {
        await dropTestSchema(pool, schema);
      } finally {
        await pool.end();
        await rm(directory, { recursive: true, force: true });
      }
    }
  });
});
