import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool } from '@keeco/storage';
import type { SessionItemView } from '@keeco/contracts';
import { hydratePgSessionItems } from '../apps/api/src/session-item-hydration.js';

const descriptor = process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml';
const schema = `attribution_${newEntityId().replaceAll('-', '')}`;
const tenantId = newEntityId(),
  sessionId = newEntityId(),
  runId = newEntityId();
const agentId = newEntityId(),
  revisionId = newEntityId();
let pool: Pool | undefined;
describe.skipIf(!existsSync(descriptor))(
  'sealed agent attribution in an isolated test database',
  () => {
    beforeAll(async () => {
      const config = await loadConfig(descriptor);
      if (!config.database) throw new Error('Dedicated test database required');
      const endpoint = (connection: string) => {
        const url = new URL(connection);
        return `${url.hostname}:${url.port || '5432'}${url.pathname}`;
      };
      if (existsSync('config/local.yaml')) {
        const local = await loadConfig('config/local.yaml');
        if (
          local.database &&
          endpoint(local.database.connectionString) === endpoint(config.database.connectionString)
        )
          throw new Error('Test database must be separate from the daily-use database');
      }
      pool = createPool({ ...config.database, schema, maxConnections: 2 }, () => undefined);
      await pool.query(`CREATE SCHEMA "${schema}"`);
      await pool.query(`CREATE TABLE agent_runs (id text, tenant_id text, session_id text, output text, status text, failure jsonb, input jsonb, binding jsonb, run_role text default 'root');
      CREATE TABLE agent_revisions (id text, tenant_id text, agent_id text, revision_digest text, canonical_spec jsonb);
      CREATE TABLE agent_call_correlations (run_id text, call_id text, kind text, dispatch_state text, receipt jsonb, intent jsonb);
      CREATE TABLE agent_calls (run_id text, id text, kind text, status text, result jsonb, error jsonb)`);
      await pool.query('INSERT INTO agent_revisions VALUES ($1,$2,$3,$4,$5)', [
        revisionId,
        tenantId,
        agentId,
        'digest',
        { metadata: { name: 'Agent 行业发展报告' } }
      ]);
      await pool.query('INSERT INTO agent_runs VALUES ($1,$2,$3,$4,$5,NULL,$6,$7)', [
        runId,
        tenantId,
        sessionId,
        '报告链接',
        'running',
        {},
        { agent: { agentId, revisionId, revisionDigest: 'digest' } }
      ]);
    });
    afterAll(async () => {
      if (!pool) return;
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool.end();
      }
    });
    it('reads the immutable name for processing and final replies without crossing tenant/session boundaries', async () => {
      const item: SessionItemView = {
        itemId: newEntityId(),
        sessionId,
        kind: 'call',
        revision: 1,
        throughCursor: '1',
        audience: 'members',
        parentItemId: null,
        payload: { runId }
      };
      const sources = {
        admission: { getInput: async () => null },
        resources: { getSurface: async () => null }
      };
      const hydrate = (scope = { tenantId }, items = [item]) =>
        hydratePgSessionItems(pool!, scope, items, sources);
      expect((await hydrate())[0]?.payload).toMatchObject({
        agentProfile: { agentId, name: 'Agent 行业发展报告' }
      });
      const foreignTenant = (await hydrate({ tenantId: newEntityId() }))[0];
      expect(foreignTenant?.payload).toEqual(item.payload);
      expect(foreignTenant?.process).toMatchObject({ kind: 'tool', status: 'unknown' });
      const otherSession = { ...item, sessionId: newEntityId() };
      const foreignSession = (await hydrate({ tenantId }, [otherSession]))[0];
      expect(foreignSession?.payload).toEqual(otherSession.payload);
      expect(foreignSession?.process).toMatchObject({ kind: 'tool', status: 'unknown' });
      await pool!.query("UPDATE agent_runs SET status='succeeded'");
      expect(
        (await hydrate({ tenantId }, [{ ...item, kind: 'agent_message' }]))[0]?.payload
      ).toMatchObject({ text: '报告链接', agentProfile: { agentId, name: 'Agent 行业发展报告' } });
      const answer = { ...item, kind: 'agent_message' as const, itemId: 'run:' + runId };
      expect((await hydrate({ tenantId }, [answer]))[0]?.contribution).toEqual({
        runId,
        agentId,
        revisionId,
        name: 'Agent 行业发展报告'
      });
      await pool!.query("UPDATE agent_runs SET run_role='child'");
      expect((await hydrate({ tenantId }, [answer]))[0]?.contribution).toBeUndefined();
      await pool!.query("UPDATE agent_runs SET binding='{}'");
      expect((await hydrate())[0]?.payload).toMatchObject({ agentProfile: null });
    });
  }
);
