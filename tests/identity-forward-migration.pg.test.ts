import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool, migrate } from '@keeco/storage';

const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;

suite('identity forward migration on the previously applied schema', () => {
  it('preserves rows and ledger, validates new IDs, and owns pending proofs by login host', async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('Independent TEST database required');
    const schema = `identity_forward_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...config.database, schema }, () => {});
    const directory = resolve('migrations');
    try {
      await migrate(pool, directory, schema, { throughVersion: '0251' });
      // Deliberately preserve a pre-existing, pre-UUID account for this upgrade.
      await pool.query("INSERT INTO identity_accounts(id) VALUES ('legacy-account')");
      await migrate(pool, directory, schema, { throughVersion: '0252' });
      const accountId = newEntityId();
      const hostId = newEntityId();
      await pool.query('INSERT INTO identity_accounts(id) VALUES ($1)', [accountId]);
      await pool.query('INSERT INTO identity_local_defaults(account_id) VALUES ($1)', [accountId]);
      await pool.query('INSERT INTO platform_login_hosts(id,hostname) VALUES ($1,$2)', [
        hostId,
        'identity-test.example.test'
      ]);
      const insertFlow = (host: string) =>
        pool.query(
          `INSERT INTO identity_external_login_flows
         (id,token_hash,browser_hash,config_digest,host_id,subject,expires_at)
         VALUES ($1,$2,'browser-digest','config-digest',$3,'{}',now()+interval '10 minutes')`,
          [newEntityId(), randomBytes(32).toString('hex'), host]
        );
      await insertFlow(hostId);
      const snapshot = async () => ({
        accounts: (await pool.query('SELECT * FROM identity_accounts ORDER BY id')).rows,
        defaults: (await pool.query('SELECT * FROM identity_local_defaults')).rows,
        flows: (await pool.query('SELECT * FROM identity_external_login_flows ORDER BY id')).rows,
        ledger: (await pool.query("SELECT * FROM keeco_schema_migrations WHERE name LIKE '0252_%'"))
          .rows
      });
      const before = await snapshot();
      expect(before.ledger[0].checksum).toBe(
        '880a443d6594538c832444cdf188b5a94b2bd0efec34000ebc3447667f1a2f90'
      );
      await expect(
        pool.query("UPDATE identity_accounts SET status='disabled' WHERE id='legacy-account'")
      ).rejects.toMatchObject({ code: '23514' });
      expect(await migrate(pool, directory, schema, { throughVersion: '0253' })).toEqual([
        '0253_identity_legacy_update_and_flow_owner.sql'
      ]);
      expect(await snapshot()).toEqual(before);
      expect(await migrate(pool, directory, schema, { throughVersion: '0253' })).toEqual([]);
      await pool.query("UPDATE identity_accounts SET status='disabled' WHERE id='legacy-account'");
      await expect(
        pool.query("INSERT INTO identity_accounts(id) VALUES ('invalid-new-id')")
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        pool.query('UPDATE identity_accounts SET id=$1 WHERE id=$2', [newEntityId(), accountId])
      ).rejects.toMatchObject({ code: '23514' });
      await expect(insertFlow(newEntityId())).rejects.toMatchObject({ code: '23503' });
      await pool.query('DELETE FROM platform_login_hosts WHERE id=$1', [hostId]);
      expect((await pool.query('SELECT * FROM identity_external_login_flows')).rows).toEqual([]);
      expect(
        (await pool.query('SELECT id FROM identity_accounts WHERE id=$1', [accountId])).rows
      ).toEqual([{ id: accountId }]);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  }, 120000);
});
