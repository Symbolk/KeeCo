import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { ensureTestLocalOwner, seedLegacyLocalAccount } from './helpers/local-owner.js';
import { SqliteDatabase } from '@keeco/storage/local';
import {
  DesktopExternalAgentSetup,
  DesktopExternalAgentDiscovery
} from '@keeco/plugins/builtin/external-agents';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
it.each(['legacy', 'preserved', 'v2', 'v4', 'unknown'] as const)(
  'verifies %s migration history without rewriting saved model or checksums',
  async (kind) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-settings-migration-'));
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    let db = await SqliteDatabase.open(join(root, 'db.sqlite'));
    cleanup.push(() => db.close());
    await db.migrate('external-agent-settings', 1, [
      {
        sql: `CREATE TABLE external_agent_settings (
        account_id TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
        PRIMARY KEY (account_id, provider))`
      }
    ]);
    await db.migrate('external-agent-settings', 2, [
      {
        sql: "ALTER TABLE external_agent_settings ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'oauth'"
      },
      { sql: "ALTER TABLE external_agent_settings ADD COLUMN base_url TEXT NOT NULL DEFAULT ''" },
      { sql: 'ALTER TABLE external_agent_settings ADD COLUMN sealed_key TEXT' }
    ]);
    const preserve =
      "UPDATE external_agent_settings SET auth_mode='local' WHERE provider IN ('codex','claude-code') AND auth_mode='oauth'";
    if (kind !== 'v2')
      await db.migrate('external-agent-settings', 3, [
        {
          sql:
            kind === 'legacy'
              ? preserve.replace("auth_mode='local'", "auth_mode='local',model=''")
              : kind === 'unknown'
                ? 'SELECT 1'
                : preserve
        }
      ]);
    if (kind === 'v4') await db.migrate('external-agent-settings', 4, [{ sql: preserve }]);
    const account = await seedLegacyLocalAccount(db);
    const owner = await ensureTestLocalOwner(db);
    await db.query(
      'INSERT INTO external_agent_settings(account_id,provider,model,auth_mode) VALUES(?,?,?,?)',
      [account, 'codex', 'my-selected-model', kind === 'v2' ? 'oauth' : 'local']
    );
    if (kind !== 'v2')
      await db.query(
        'INSERT INTO external_agent_settings(account_id,provider,model,auth_mode) VALUES(?,?,?,?)',
        [account, 'claude-code', 'explicit-oauth-model', 'oauth']
      );
    const before = (
      await db.query(
        'SELECT version,checksum FROM keeco_domain_migrations WHERE domain=? ORDER BY version',
        ['external-agent-settings']
      )
    ).rows;
    const make = () =>
      new DesktopExternalAgentSetup(db, new DesktopExternalAgentDiscovery({}, root, ''), '');
    if (kind === 'unknown') {
      await expect(make().initialize()).rejects.toThrow('sqlite_migration_checksum_mismatch');
      return;
    }
    await make().initialize();
    await db.close();
    db = await SqliteDatabase.open(join(root, 'db.sqlite'));
    await make().initialize();
    expect(
      (
        await db.query(
          'SELECT model,auth_mode FROM external_agent_settings WHERE owner_id=? AND provider=?',
          [owner.ownerId, 'codex']
        )
      ).rows[0]
    ).toEqual({ model: 'my-selected-model', auth_mode: 'local' });
    expect(
      (
        await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
          'external-agent-settings'
        ])
      ).rows[0]?.version
    ).toBe(5);
    const after = (
      await db.query(
        'SELECT version,checksum FROM keeco_domain_migrations WHERE domain=? ORDER BY version',
        ['external-agent-settings']
      )
    ).rows;
    expect(after.slice(0, before.length)).toEqual(before);
    if (kind !== 'v2')
      expect(
        (
          await db.query(
            'SELECT model,auth_mode FROM external_agent_settings WHERE owner_id=? AND provider=?',
            [owner.ownerId, 'claude-code']
          )
        ).rows[0]
      ).toEqual({ model: 'explicit-oauth-model', auth_mode: 'oauth' });
  }
);
