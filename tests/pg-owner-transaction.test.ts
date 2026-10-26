import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, pgExecutor, pgTransaction } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';

it('rolls back joined owner writes after a caught nested failure and rejects escaped transaction work', async () => {
  const config = await loadConfig('.local/test-database.yaml');
  if (!config.database) throw new Error('Independent TEST database required');
  const admin = createPool({ ...config.database, maxConnections: 2 }, () => {});
  const schema = `owner_tx_${randomBytes(8).toString('hex')}`;
  let pool: ReturnType<typeof createPool> | undefined;
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = createPool({ ...config.database, schema, maxConnections: 2 }, () => {});
    const ownerPool = pool;
    await pool.query('CREATE TABLE owner_writes (id TEXT PRIMARY KEY)');
    await expect(
      pgTransaction(pool, async (client) => {
        await client.query('INSERT INTO owner_writes VALUES ($1)', [newEntityId()]);
        await pgTransaction(ownerPool, async (joined) => {
          expect(joined).toBe(client);
          expect(pgExecutor(ownerPool)).toBe(client);
          await joined.query('INSERT INTO owner_writes VALUES ($1)', [newEntityId()]);
          throw new Error('owner activation failed');
        }).catch(() => undefined);
      })
    ).rejects.toThrow('owner activation failed');
    expect((await pool.query('SELECT * FROM owner_writes')).rowCount).toBe(0);
    expect(pgExecutor(pool)).toBe(pool);

    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let escaped!: Promise<string>;
    await pgTransaction(pool, async (client) => {
      await client.query('INSERT INTO owner_writes VALUES ($1)', [newEntityId()]);
      escaped = (async () => {
        await gate;
        try {
          pgExecutor(ownerPool);
          return 'unexpected success';
        } catch (error) {
          return (error as Error).message;
        }
      })();
    });
    resume();
    expect(await escaped).toBe('pg_transaction_closed');
    expect((await pool.query('SELECT * FROM owner_writes')).rowCount).toBe(1);
  } finally {
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
