/* global AbortController */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse } from 'yaml';
import pg from 'pg';
import { newEntityId } from '@keeco/ids';
import { createPluginEngine } from '../../../packages/plugins/src/modules/appweave/engine/host-adapter.mjs';
import { digest } from '../../../packages/plugins/src/modules/appweave/engine/state.mjs';

const upstreamRoot = process.env.APPWEAVE_UPSTREAM_ROOT;
const databaseConfig = process.env.APPWEAVE_TEST_DATABASE_CONFIG;
test(
  'native PostgreSQL probe uses a scoped read-only account and fresh live schema',
  { skip: !upstreamRoot || !databaseConfig, timeout: 60000 },
  async () => {
    const config = parse(await readFile(databaseConfig, 'utf8'));
    const url = new URL(config.database.connectionString);
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      !url.pathname.startsWith('/appweave_test_')
    )
      throw Error('explicit disposable AppWeave database required');
    const pool = new pg.Pool({ connectionString: url.href });
    const root = await mkdtemp(join(tmpdir(), 'weave-db-test-'));
    const suffix = randomBytes(8).toString('hex'),
      schema = 'weave_' + suffix,
      role = 'weave_reader_' + suffix;
    const password = randomBytes(32).toString('hex');
    let engine;
    try {
      await pool.query(`CREATE SCHEMA "${schema}"`);
      await pool.query(
        `CREATE TABLE "${schema}".items (id bigint PRIMARY KEY, name text NOT NULL)`
      );
      await pool.query(`INSERT INTO "${schema}".items VALUES (1, 'fixture')`);
      await pool.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}'`);
      await pool.query(`GRANT USAGE ON SCHEMA "${schema}" TO "${role}"`);
      await pool.query(`GRANT SELECT ON ALL TABLES IN SCHEMA "${schema}" TO "${role}"`);
      url.username = role;
      url.password = password;
      const file = join(root, 'sources.json');
      await writeFile(
        file,
        JSON.stringify({
          fixture: { engine: 'postgres', url: url.href, databases: [schema], profile: true }
        }),
        { mode: 0o600 }
      );
      engine = await createPluginEngine({
        configuration: {
          upstreamRoot,
          upstreamSeal: digest(await readFile(join(upstreamRoot, 'keeco-source-seal.json'))),
          databaseSourcesFile: file
        },
        evidenceDirectory: join(root, 'evidence')
      });
      const call = (sourceRef) =>
        engine.call({
          toolName: 'appweave.database.probe',
          arguments: { sourceRef },
          invocationId: newEntityId(),
          signal: new AbortController().signal,
          assertCurrent: async () => {}
        });
      await assert.rejects(call('unregistered'), /not_authorized/);
      const first = (await call('fixture')).structuredContent.result;
      assert.equal(first.state, 'done');
      assert.equal(first.detail.tables, 1);
      assert.equal(first.detail.samples, 'not_collected');
      const schemaFile = JSON.parse(
        await readFile(join(root, 'evidence/tasks', first.id, 'physical_schema.json'), 'utf8')
      );
      assert.equal(schemaFile.schemas[0].table_name, 'items');
      await pool.query(`ALTER TABLE "${schema}".items ADD COLUMN description text`);
      const second = (await call('fixture')).structuredContent.result;
      assert.notEqual(second.id, first.id);
      assert.notEqual(second.detail.fingerprint, first.detail.fingerprint);
      assert(!JSON.stringify(second).includes(password));
    } finally {
      await engine?.dispose();
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.query(`DROP ROLE IF EXISTS "${role}"`);
      await pool.end();
      await rm(root, { recursive: true, force: true });
    }
  }
);
