import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool, migrate } from '@keeco/storage';
import {
  PgCredentialStore,
  credentialKey,
  type CredentialMutationReader
} from '@keeco/credentials';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import {
  ConnectionsService,
  PgConnectionCoreStore,
  createInMemoryTestConnector
} from '@keeco/connections';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

const configPath = process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml';
const test = existsSync(configPath) ? it : it.skip;

test('legacy native-authority checks reuse credential transactions under a full two-connection pool', async () => {
  const config = await loadConfig(configPath);
  if (!config.database) throw new Error('Isolated test database required');
  const schema = `connection_legacy_${randomBytes(6).toString('hex')}`;
  const pool = createPool(
    { ...boundedTestDatabase(config.database, schema), maxConnections: 2 },
    () => {}
  );
  const credentials = new PgCredentialStore(
    pool,
    new SecretsBox({ masterKey: generateMasterKey() })
  );
  const adapter = createInMemoryTestConnector();
  const service = new ConnectionsService({
    store: credentials,
    coreStore: new PgConnectionCoreStore(pool, schema),
    resolveAccountId: async (_tenant, user) => user,
    adapters: [adapter.adapter],
    captureLegacyUse: async (_connector, _scope, reader) => {
      await (reader ?? pool).query('SELECT 1', []);
      return async (current) => {
        await (current ?? pool).query('SELECT 1', []);
      };
    }
  });
  const tenantId = newEntityId(),
    userId = newEntityId();
  try {
    await migrate(pool, resolve('migrations'), schema);
    const created = await Promise.allSettled(
      [0, 1].map(async () =>
        service.connect({
          tenantId,
          userId,
          connectorId: 'test-service',
          visibility: 'personal',
          account: {}
        })
      )
    );
    expect(created.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    const records = created.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : []
    );
    const results = await Promise.allSettled(
      records.map((row) => service.refresh(tenantId, userId, row.connectionId))
    );
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await service.listServices(tenantId, userId)).toHaveLength(2);
    // Repository publication supplies a transaction-scoped identity/credential reader.
    adapter.adapter.invoke = async (_operation, _credential, _input, context) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await context.authority!.revalidate({
          database: { query: (sql, params) => client.query(sql, [...params]) },
          resolveAccountId: async (_tenant, user) => user,
          readRecord: (tenant, key) => credentials.readRecordUsing(client, tenant, key)
        });
        await client.query('COMMIT');
        return { accepted: true };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };
    const invoked = await Promise.allSettled(
      records.map((row) =>
        service.invoke(
          tenantId,
          userId,
          {
            connectorId: 'test-service',
            connectionId: row.connectionId,
            operations: ['echo']
          },
          'echo',
          {}
        )
      )
    );
    expect(invoked.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    let escaped: CredentialMutationReader | undefined;
    await credentials.modifyRecord(
      tenantId,
      credentialKey('connection', records[0]!.connectionId),
      (_current, reader) => {
        escaped = reader;
        return undefined;
      }
    );
    expect(escaped).toBeDefined();
    await expect(escaped!.query('SELECT 1', [])).rejects.toThrow(
      'credential_mutation_reader_closed'
    );
  } finally {
    service.close();
    await dropTestSchema(pool, schema);
    await pool.end();
  }
}, 30_000);
