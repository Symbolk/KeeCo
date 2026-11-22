import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import Fastify from 'fastify';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { openKeeConversationActivity } from '../apps/api/src/kee/conversation-activity.js';
import { registerKeeSync } from '../apps/api/src/kee/sync.js';

it('reopens the applied conversation authority migration without changing existing authority rows', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-conversation-migration-'));
  const path = join(directory, 'owner.sqlite');
  let database = await SqliteDatabase.open(path);
  try {
    await database.transaction([
      {
        script: true,
        sql: `
      CREATE TABLE kee_subjects(id TEXT PRIMARY KEY);
      CREATE TABLE session_inputs(id TEXT PRIMARY KEY, actor_type TEXT, authority_ceiling TEXT);
      CREATE TABLE agent_runs(id TEXT PRIMARY KEY, run_role TEXT, authority TEXT, composition_publication_id TEXT);
    `
      }
    ]);
    await openKeeConversationActivity(database);
    const subject = newEntityId(),
      run = newEntityId();
    await database.transaction([
      { sql: 'INSERT INTO kee_subjects(id) VALUES(?)', params: [subject] },
      {
        sql: 'INSERT INTO kee_conversation_authorities VALUES(?,?,?,?,?,?,?)',
        params: [run, subject, newEntityId(), newEntityId(), newEntityId(), newEntityId(), null]
      }
    ]);
    const before = await database.query('SELECT * FROM kee_conversation_authorities');
    await database.close();
    database = await SqliteDatabase.open(path);
    await openKeeConversationActivity(database);
    expect(await database.query('SELECT * FROM kee_conversation_authorities')).toEqual(before);
    const versions = await database.query(
      'SELECT version FROM keeco_schema_versions WHERE domain=?',
      ['kee-conversation-authority']
    );
    expect(versions.rows).toEqual([{ version: 2 }]);
    const checksum = await database.query(
      'SELECT checksum FROM keeco_domain_migrations WHERE domain=? AND version=2',
      ['kee-conversation-authority']
    );
    expect(checksum.rows[0]?.checksum).toBe(
      'c4e0d82bfa5a4bbd39689781c170b0a22c88ff4930a45e851ad61e26904f29e7'
    );
  } finally {
    await database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('reopens the applied sync migration and preserves subscription change tokens', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-sync-migration-'));
  let database = await SqliteDatabase.open(join(directory, 'owner.sqlite'));
  let app = Fastify();
  const register = () =>
    registerKeeSync(
      app,
      database,
      {} as Parameters<typeof registerKeeSync>[2],
      {} as Parameters<typeof registerKeeSync>[3],
      {
        current: async () => null,
        memory: {} as Parameters<typeof registerKeeSync>[4]['memory'],
        cloud: {} as Parameters<typeof registerKeeSync>[4]['cloud'],
        canRead: async () => false
      }
    );
  try {
    await database.query('CREATE TABLE host_owners(owner_id TEXT PRIMARY KEY)');
    await register();
    await database.query("INSERT INTO host_owners VALUES('owner')");
    await database.query(
      "INSERT INTO kee_sync_subscriptions(id,owner_id,source_session,target,enabled,status,token) VALUES('stream','owner','session','{}',0,'stopped','existing-token')"
    );
    const before = await database.query('SELECT * FROM kee_sync_subscriptions');
    await app.close();
    await database.close();
    database = await SqliteDatabase.open(join(directory, 'owner.sqlite'));
    app = Fastify();
    await register();
    expect(await database.query('SELECT * FROM kee_sync_subscriptions')).toEqual(before);
    const migration = await database.query(
      'SELECT checksum FROM keeco_domain_migrations WHERE domain=? AND version=3',
      ['kee-session-sync']
    );
    expect(migration.rows[0]?.checksum).toBe(
      '6a1984dac300569c3404d4d79d87e41c1624a5b3666f76d8062f8a9ba05a9074'
    );
  } finally {
    await app.close();
    await database.close();
    await rm(directory, { recursive: true, force: true });
  }
});
