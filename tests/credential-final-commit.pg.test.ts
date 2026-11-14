import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import {
  PgCredentialStore,
  credentialKey,
  type CredentialMutationReader
} from '@keeco/credentials';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { ExternalAppData } from '../apps/api/src/external-app-data.js';
import {
  PgExternalAppDataStorage,
  EXTERNAL_APP_DATA_TABLE_SQL
} from '../apps/api/src/external-app-data-storage.js';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

// Real PostgreSQL/crypto only. No model, platform credentials or daily data.
type FinalReader = CredentialMutationReader & {
  beforeCommit?: (
    checks: readonly {
      sql: string;
      params: readonly (string | number | null)[];
      expectRows: number;
    }[]
  ) => void;
};
async function fixture() {
  const config = await loadConfig('.local/test-database.yaml');
  if (!config.database) throw new Error('isolated PostgreSQL required');
  const schema = `credential_final_${randomBytes(6).toString('hex')}`;
  const settings = { ...boundedTestDatabase(config.database, schema), maxConnections: 1 };
  const pool = createPool(settings, () => {}),
    peer = createPool(settings, () => {});
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    await pool.query(
      `CREATE TABLE credential_records(tenant_id TEXT NOT NULL,scope TEXT NOT NULL,record_id TEXT NOT NULL,sealed_payload TEXT NOT NULL,updated_at TIMESTAMPTZ NOT NULL,PRIMARY KEY(tenant_id,scope,record_id))`
    );
    await pool.query('CREATE TABLE policy(id TEXT PRIMARY KEY, allowed BOOLEAN NOT NULL)');
    await pool.query("INSERT INTO policy VALUES('current',true),('other',true)");
    await pool.query('CREATE TABLE domain_data(value TEXT NOT NULL)');
    const store = new PgCredentialStore(pool, new SecretsBox({ masterKey: generateMasterKey() }));
    const tenant = newEntityId(),
      key = credentialKey('external-app-data-key', newEntityId());
    return {
      pool,
      peer,
      store,
      tenant,
      key,
      async close() {
        await peer.end();
        try {
          await dropTestSchema(pool, schema);
        } finally {
          await pool.end();
        }
      }
    };
  } catch (error) {
    await peer.end();
    try {
      await dropTestSchema(pool, schema);
    } finally {
      await pool.end();
    }
    throw error;
  }
}
const check = (id = 'current') => ({
  sql: 'SELECT id FROM policy WHERE id=$1 AND allowed FOR SHARE',
  params: [id],
  expectRows: 1
});

it('rejects authority revoked after callback completion at the actual credential INSERT, using the same transaction', async () => {
  const f = await fixture();
  let pending: Promise<unknown> | undefined;
  const held = await f.peer.connect();
  try {
    await held.query(
      "SELECT pg_advisory_lock(hashtextextended(current_schema() || ':credential-final-test',0))"
    );
    await f.pool.query(
      `CREATE FUNCTION hold_credential() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(hashtextextended(current_schema() || ':credential-final-test',0)); RETURN NEW; END $$`
    );
    await f.pool.query(
      'CREATE TRIGGER hold_credential BEFORE INSERT ON credential_records FOR EACH ROW EXECUTE FUNCTION hold_credential()'
    );
    pending = f.store.modifyRecord(f.tenant, f.key, async (_current, reader) => {
      const r = reader as FinalReader;
      // The old implementation has no final registration and incorrectly commits.
      r.beforeCommit?.([check()]);
      await r.query("INSERT INTO domain_data VALUES('must-roll-back')", []);
      return { state: 'active', key: 'isolated-secret' };
    });
    const rejected = pending.then(
      () => null,
      (error: unknown) => error
    );
    let waiting = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      const row = await held.query(
        "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND query LIKE 'INSERT INTO credential_records%' AND wait_event='advisory'"
      );
      if (row.rows.length) {
        waiting = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(waiting).toBe(true);
    await held.query("UPDATE policy SET allowed=false WHERE id='current'");
    await held.query(
      "SELECT pg_advisory_unlock(hashtextextended(current_schema() || ':credential-final-test',0))"
    );
    expect(await rejected).toMatchObject({ message: 'credential_commit_guard_failed' });
    expect((await f.pool.query('SELECT * FROM credential_records')).rows).toEqual([]);
    expect((await f.pool.query('SELECT * FROM domain_data')).rows).toEqual([]);
    expect(
      (await held.query("SELECT allowed FROM policy WHERE id='current'")).rows[0]?.allowed
    ).toBe(false);
    await held.query("UPDATE policy SET allowed=true WHERE id='current'");
    await f.store.modifyRecord(f.tenant, f.key, (_current, reader) => {
      (reader as FinalReader).beforeCommit?.([check()]);
      return { state: 'active' };
    });
    expect(await f.store.readRecord(f.tenant, f.key)).toEqual({ state: 'active' });
  } finally {
    await held.query(
      "SELECT pg_advisory_unlock(hashtextextended(current_schema() || ':credential-final-test',0))"
    );
    await pending?.catch(() => {});
    held.release();
    await f.close();
  }
});

it('checks read-only credential mutations after domain writes and snapshots guards before the callback closes', async () => {
  const f = await fixture();
  let retained: FinalReader | undefined;
  try {
    await expect(
      f.store.modifyRecord(f.tenant, f.key, async (_current, reader) => {
        retained = reader as FinalReader;
        const predicate = check();
        retained.beforeCommit?.([predicate]);
        predicate.params[0] = 'other';
        predicate.sql = 'SELECT 1';
        await retained.query("INSERT INTO domain_data VALUES('must-roll-back')", []);
        await retained.query("UPDATE policy SET allowed=false WHERE id='current'", []);
        return undefined;
      })
    ).rejects.toThrow('credential_commit_guard_failed');
    expect((await f.pool.query('SELECT * FROM domain_data')).rows).toEqual([]);
    await expect(retained!.query('SELECT 1', [])).rejects.toThrow(
      'credential_mutation_reader_closed'
    );
    expect(() => retained!.beforeCommit?.([check()])).toThrow('credential_mutation_reader_closed');
  } finally {
    await f.close();
  }
});

it('uses wall-clock expiry after the real credential write, not the transaction start time', async () => {
  const f = await fixture();
  try {
    await f.pool.query('CREATE TABLE deadline(expires_at TIMESTAMPTZ NOT NULL)');
    await f.pool.query(
      `CREATE FUNCTION delay_credential() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.1); RETURN NEW; END $$`
    );
    await f.pool.query(
      'CREATE TRIGGER delay_credential BEFORE INSERT ON credential_records FOR EACH ROW EXECUTE FUNCTION delay_credential()'
    );
    await expect(
      f.store.modifyRecord(f.tenant, f.key, async (_current, reader) => {
        if (!reader?.beforeCommit) throw new Error('commit guard required');
        await reader.query(
          "INSERT INTO deadline VALUES(clock_timestamp()+interval '40 milliseconds')",
          []
        );
        reader.beforeCommit([
          {
            sql: 'SELECT 1 FROM deadline WHERE expires_at>clock_timestamp()',
            params: [],
            expectRows: 1
          }
        ]);
        return { state: 'active' };
      })
    ).rejects.toThrow('credential_commit_guard_failed');
    expect((await f.pool.query('SELECT * FROM credential_records')).rows).toEqual([]);
    expect((await f.pool.query('SELECT * FROM deadline')).rows).toEqual([]);
  } finally {
    await f.close();
  }
});

for (const action of ['provision', 'destroy'] as const) {
  it(`external container ${action} rolls back if authority changes at the actual key INSERT`, async () => {
    const f = await fixture();
    try {
      await f.pool.query(EXTERNAL_APP_DATA_TABLE_SQL);
      const storage = new PgExternalAppDataStorage(f.pool);
      const binding = {
        installationId: newEntityId(),
        tenantId: f.tenant,
        owner: { kind: 'account' as const, id: newEntityId() },
        providerAppId: newEntityId(),
        externalAccountId: newEntityId()
      };
      const data = new ExternalAppData(
        f.store,
        storage,
        async (_binding, _action, _scope, reader) => {
          const rows = await (reader ?? f.pool).query(
            "SELECT id FROM policy WHERE id='current' AND allowed",
            []
          );
          if (rows.rows.length !== 1) throw new Error('authority revoked');
        },
        async (_binding, _action, _scope, reader, task) => {
          // Outer calls surround credential mutation. Only its actual reader can enroll checks.
          if (reader) {
            if (!reader.beforeCommit) throw new Error('commit guard required');
            reader.beforeCommit([check()]);
          }
          return task();
        }
      );
      if (action === 'destroy') {
        await data.provision(binding);
        await data.write(binding, '', 'original', new Uint8Array([1, 2, 3]));
      }
      const before = (await f.pool.query('SELECT * FROM credential_records')).rows;
      const content = (await f.pool.query('SELECT * FROM plugin_resource_data_records')).rows;
      await f.pool.query(
        `CREATE FUNCTION revoke_at_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE policy SET allowed=false WHERE id='current'; RETURN NEW; END $$`
      );
      await f.pool.query(
        'CREATE TRIGGER revoke_at_insert AFTER INSERT OR UPDATE ON credential_records FOR EACH ROW EXECUTE FUNCTION revoke_at_insert()'
      );
      await expect(data[action](binding)).rejects.toThrow('credential_commit_guard_failed');
      expect((await f.pool.query('SELECT * FROM credential_records')).rows).toEqual(before);
      expect((await f.pool.query('SELECT * FROM plugin_resource_data_records')).rows).toEqual(
        content
      );
      await f.pool.query('DROP TRIGGER revoke_at_insert ON credential_records');
      await data[action](binding);
      const key = credentialKey('external-app-data-key', binding.installationId);
      expect(await f.store.readRecord(f.tenant, key)).toMatchObject({
        state: action === 'destroy' ? 'destroyed' : 'active'
      });
      if (action === 'destroy') {
        expect((await f.pool.query('SELECT * FROM plugin_resource_data_records')).rows).toEqual([]);
        await expect(data.provision(binding)).rejects.toThrow('external_app_data_revoked');
      }
    } finally {
      await f.close();
    }
  });
}
