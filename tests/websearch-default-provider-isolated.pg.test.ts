import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool } from '@keeco/storage';
import { PgPolicyStore } from '@keeco/websearch';

const descriptor = '.local/test-database.yaml';
const schema = `web_default_${newEntityId().replaceAll('-', '')}`;
const tenantId = newEntityId();
let pool: Pool | undefined;

describe.skipIf(!existsSync(descriptor))(
  'deployment search default in an isolated database schema',
  () => {
    beforeAll(async () => {
      const config = await loadConfig(descriptor);
      if (!config.database) throw new Error('explicit test database required');
      pool = createPool({ ...config.database, schema, maxConnections: 2 }, () => undefined);
      await pool.query(`CREATE SCHEMA "${schema}"`);
      await pool.query('CREATE TABLE identity_tenants (id text PRIMARY KEY)');
      await pool.query('INSERT INTO identity_tenants VALUES ($1)', [tenantId]);
      await pool.query(await readFile('migrations/0043_websearch.sql', 'utf8'));
      await pool.query(await readFile('migrations/0190_websearch_bing.sql', 'utf8'));
    });
    afterAll(async () => {
      if (!pool) return;
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool.end();
      }
    });

    it('uses the deployment default without writing a policy and preserves an explicit choice after restart', async () => {
      const store = new PgPolicyStore(pool!, schema, 'bing');
      expect(await store.read(tenantId)).toMatchObject({ providerKind: 'bing', revision: 0 });
      expect(
        (await pool!.query('SELECT count(*)::int AS count FROM websearch_policies')).rows[0]
      ).toEqual({ count: 0 });
      expect(await store.provider('bing')).toMatchObject({
        endpoint: 'https://cn.bing.com/search',
        enabled: true
      });
      await store.transaction(tenantId, async (tx) => {
        expect((await tx.read()).providerKind).toBe('bing');
        await tx.save({
          ...(await tx.read()),
          providerKind: 'duckduckgo',
          providerEnabled: false,
          internetBlacklist: ['blocked.example'],
          revision: 1
        });
      });
      const reopened = new PgPolicyStore(pool!, schema, 'bing');
      expect(await reopened.read(tenantId)).toMatchObject({
        providerKind: 'duckduckgo',
        providerEnabled: false,
        internetBlacklist: ['blocked.example'],
        revision: 1
      });
      await expect(reopened.read(newEntityId())).rejects.toMatchObject({
        code: 'authentication_error'
      });
    });
  }
);
