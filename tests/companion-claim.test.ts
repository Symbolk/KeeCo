import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { defaultCompanionSettings } from '@keeco/contracts';
import { CompanionClaim } from '../apps/api/src/companion-claim.js';
import { PersistentCompanionSettings } from '../apps/api/src/companion-settings.js';

it('refuses conflicting claims before writes, retains active source evidence, pauses the survivor and replays once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-companion-claim-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  try {
    await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)');
    await db.query(
      'CREATE TABLE session_aliases(source_kind TEXT,source_id TEXT,session_id TEXT,tenant_id TEXT)'
    );
    await db.query(
      'CREATE TABLE identity_audit_log(tenant_id TEXT,actor_user_id TEXT,actor_kind TEXT,actor_subject_id TEXT,action TEXT,resource_type TEXT,resource_id TEXT,payload TEXT,created_at TEXT)'
    );
    const from = newEntityId(),
      to = newEntityId(),
      sessionId = newEntityId(),
      tenantId = newEntityId();
    await db.query('INSERT INTO identity_accounts VALUES(?),(?)', [from, to]);
    await db.query("INSERT INTO session_aliases VALUES('personal-companion',?,?,?)", [
      from,
      sessionId,
      tenantId
    ]);
    // The retired claim driver replays pre-owner records under their original account keys.
    await db.query(`CREATE TABLE companion_settings (
      account_id TEXT PRIMARY KEY REFERENCES identity_accounts(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, settings TEXT NOT NULL, updated_at TEXT NOT NULL,
      execution_revision INTEGER NOT NULL DEFAULT 1)`);
    const settings = new PersistentCompanionSettings(
      async (sql, values) =>
        (await db.query(sql.replace(/\bsubject_id\b/g, 'account_id'), values)).rows,
      'account',
      "json_remove(settings,'$.notifications') IS NOT json_remove(?,'$.notifications')"
    );
    const active = { ...defaultCompanionSettings(), enabled: true };
    await settings.save(from, { expectedRevision: 0, settings: active });
    const claim = new CompanionClaim(db);
    await claim.initialize();
    await claim.apply(from, to, true);
    expect((await settings.read(to)).revision).toBe(0);
    await settings.save(to, { expectedRevision: 0, settings: defaultCompanionSettings() });
    await expect(claim.apply(from, to, true)).rejects.toThrow('companion_claim_settings_conflict');
    expect((await db.query('SELECT source_id FROM session_aliases')).rows[0]?.['source_id']).toBe(
      from
    );
    // Remove only this isolated conflict fixture; production never deletes a conflicting record.
    await db.query('DELETE FROM companion_settings WHERE account_id=?', [to]);
    await claim.apply(from, to);
    expect((await settings.read(from)).settings.enabled).toBe(true);
    expect(await settings.read(to)).toMatchObject({
      accountId: to,
      revision: 2,
      settings: { enabled: false }
    });
    expect(
      (await db.query('SELECT source_id,session_id FROM session_aliases')).rows[0]
    ).toMatchObject({ source_id: to, session_id: sessionId });
    await claim.apply(from, to);
    expect((await settings.read(to)).revision).toBe(2);
    expect((await db.query('SELECT * FROM companion_claim_receipts')).rows).toHaveLength(1);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
