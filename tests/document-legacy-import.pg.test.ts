import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { importLegacyDocumentHistory, documentDigest } from '@keeco/document';
import { createPool } from '@keeco/storage';

/** Exclusive schemas in the dedicated test database; never touches shared public. */
const databaseConfig = resolve('.local/test-database.yaml');
const describePg =
  process.env['DOCUMENT_IMPORT_PG'] === '1' && existsSync(databaseConfig)
    ? describe
    : describe.skip;
const ownerMarker = `document-import-${randomBytes(6).toString('hex')}`;
const migration = readFileSync(resolve('migrations/0026_document_authority.sql'), 'utf8');
const name = () => `docimp_${randomBytes(4).toString('hex')}`;
const content = Buffer.from('historical document bytes\0including null', 'utf8');

describePg('legacy Document history import (isolated PostgreSQL)', () => {
  let pool: Pool | undefined;
  let source = '';
  let target = '';
  const owned: string[] = [];

  afterEach(async () => {
    if (!pool) return;
    try {
      for (const schema of owned) {
        const marker = await pool.query(`SELECT marker FROM "${schema}".import_ownership`);
        if (marker.rows[0]?.['marker'] !== ownerMarker) {
          throw new Error(`refusing to drop ${schema}: ownership marker mismatch`);
        }
        await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
      }
    } finally {
      await pool.end();
      pool = undefined;
      owned.length = 0;
    }
  });

  async function setup(): Promise<Pool> {
    const config = await loadConfig(databaseConfig);
    if (!config.database) throw new Error('test database is not configured');
    pool = createPool(config.database, () => {});
    source = name();
    target = name();
    for (const schema of [source, target]) {
      await pool.query(`CREATE SCHEMA "${schema}"`);
      owned.push(schema);
      await pool.query(`CREATE TABLE "${schema}".import_ownership (marker text PRIMARY KEY)`);
      await pool.query(`INSERT INTO "${schema}".import_ownership VALUES ($1)`, [ownerMarker]);
    }
    const client = await pool.connect();
    try {
      await client.query(`SET search_path TO "${target}"`);
      await client.query(migration);
    } finally {
      client.release();
    }
    await pool.query(
      `CREATE TABLE "${target}".identity_users (id text PRIMARY KEY, tenant_id text NOT NULL)`
    );
    await pool.query(`CREATE TABLE "${target}".identity_migration_map (
      legacy_user_id text PRIMARY KEY, identity_user_id text NOT NULL, action text NOT NULL)`);
    for (const table of ['document_revisions', 'document_proposals', 'document_receipts']) {
      const columns =
        table === 'document_revisions'
          ? 'tenant_id, owner_user_id, document_id, version, content, content_digest, created_at'
          : table === 'document_proposals'
            ? 'tenant_id, owner_user_id, document_id, proposal_id, base_version, proposal_digest, content, metadata, status, created_at'
            : 'tenant_id, owner_user_id, document_id, request_key, request_digest, response, created_at';
      await pool.query(`CREATE TABLE "${source}"."${table}" AS
        SELECT ${columns} FROM "${target}"."${table}" WITH NO DATA`);
    }
    await pool.query(`INSERT INTO "${target}".identity_users VALUES ('new-owner', 'local')`);
    await pool.query(
      `INSERT INTO "${target}".identity_migration_map VALUES ('old-owner', 'new-owner', 'migrated')`
    );
    await pool.query(
      `INSERT INTO "${source}".document_revisions
        (tenant_id, owner_user_id, document_id, version, content, content_digest, created_at)
       VALUES ('old-tenant', 'old-owner', 'doc-1', 1, $1, $2,
         TIMESTAMPTZ '2026-09-01 00:00:00.123456+00')`,
      [content, documentDigest(content)]
    );
    await pool.query(
      `INSERT INTO "${source}".document_proposals
        (tenant_id, owner_user_id, document_id, proposal_id, base_version,
         proposal_digest, content, metadata, status, created_at)
       VALUES ('old-tenant', 'old-owner', 'doc-1', 'proposal-1', 1, $1, $2,
         '{"review":true}'::jsonb, 'pending', TIMESTAMPTZ '2026-09-02 00:00:00.987654+00')`,
      ['a'.repeat(64), Buffer.from('proposal body')]
    );
    await pool.query(
      `INSERT INTO "${source}".document_receipts
        (tenant_id, owner_user_id, document_id, request_key, request_digest, response, created_at)
       VALUES ('old-tenant', 'old-owner', 'doc-1', 'request-1', $1,
         '{"version":1,"documentId":"doc-1"}'::jsonb,
         TIMESTAMPTZ '2026-09-03 00:00:00.555555+00')`,
      ['b'.repeat(64)]
    );
    return pool;
  }

  async function count(table: string): Promise<number> {
    const result = await pool!.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM "${target}"."${table}"`
    );
    return Number(result.rows[0]?.count);
  }

  it('dry-runs without writes, then preserves bytes, JSON, time, and mapped owner', async () => {
    const db = await setup();
    const options = { sourceSchema: source, targetSchema: target };
    const plan = await importLegacyDocumentHistory(db, options);
    expect(plan.source).toEqual({
      document_revisions: 1,
      document_proposals: 1,
      document_receipts: 1
    });
    expect(plan.written.document_revisions).toBe(0);
    expect(await count('document_revisions')).toBe(0);
    const applied = await importLegacyDocumentHistory(db, {
      ...options,
      mode: 'apply',
      planDigest: plan.planDigest
    });
    expect(applied.written).toEqual(plan.source);
    expect(applied.verified).toEqual(plan.source);
    const row = await db.query(
      `SELECT tenant_id, owner_user_id, content, content_digest, format, source_name,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
        FROM "${target}".document_revisions`
    );
    expect(row.rows[0]).toEqual({
      tenant_id: 'local',
      owner_user_id: 'new-owner',
      content,
      content_digest: documentDigest(content),
      format: '',
      source_name: '',
      created_at: '2026-09-01T00:00:00.123456Z'
    });
    const proposal = await db.query(
      `SELECT content, metadata, status,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
       FROM "${target}".document_proposals`
    );
    expect(proposal.rows[0]).toEqual({
      content: Buffer.from('proposal body'),
      metadata: { review: true },
      status: 'pending',
      created_at: '2026-09-02T00:00:00.987654Z'
    });
    const receipt = await db.query(`SELECT response FROM "${target}".document_receipts`);
    expect(receipt.rows[0]?.['response']).toEqual({ version: 1, documentId: 'doc-1' });
    const replayPlan = await importLegacyDocumentHistory(db, options);
    expect(replayPlan.alreadyPresent).toEqual(plan.source);
    const replay = await importLegacyDocumentHistory(db, {
      ...options,
      mode: 'apply',
      planDigest: replayPlan.planDigest
    });
    expect(replay.written).toEqual({
      document_revisions: 0,
      document_proposals: 0,
      document_receipts: 0
    });
  });

  it('refuses stale plans and leaves target empty', async () => {
    const db = await setup();
    const options = { sourceSchema: source, targetSchema: target };
    const plan = await importLegacyDocumentHistory(db, options);
    await db.query(`UPDATE "${source}".document_receipts SET response = '{"version":2}'::jsonb`);
    await expect(
      importLegacyDocumentHistory(db, { ...options, mode: 'apply', planDigest: plan.planDigest })
    ).rejects.toMatchObject({ code: 'plan_changed' });
    expect(await count('document_revisions')).toBe(0);
  });

  it('rejects source revisions whose digest does not match the stored bytes', async () => {
    const db = await setup();
    await db.query(`UPDATE "${source}".document_revisions SET content_digest = $1`, [
      'f'.repeat(64)
    ]);
    await expect(
      importLegacyDocumentHistory(db, { sourceSchema: source, targetSchema: target })
    ).rejects.toMatchObject({ code: 'invalid_source_digest' });
    expect(await count('document_revisions')).toBe(0);
  });

  it('refuses conflicting target data without overwriting it', async () => {
    const db = await setup();
    await db.query(
      `INSERT INTO "${target}".document_revisions
        (tenant_id, owner_user_id, document_id, version, content, content_digest)
       VALUES ('local', 'new-owner', 'doc-1', 1, $1, $2)`,
      [Buffer.from('different'), documentDigest(Buffer.from('different'))]
    );
    await expect(
      importLegacyDocumentHistory(db, { sourceSchema: source, targetSchema: target })
    ).rejects.toMatchObject({ code: 'target_conflict' });
    expect(await count('document_revisions')).toBe(1);
  });

  it('refuses missing identities and colliding projected keys', async () => {
    const db = await setup();
    await db.query(`DELETE FROM "${target}".identity_migration_map`);
    await expect(
      importLegacyDocumentHistory(db, { sourceSchema: source, targetSchema: target })
    ).rejects.toMatchObject({ code: 'unsafe_mapping' });
    await db.query(
      `INSERT INTO "${target}".identity_migration_map VALUES ('old-owner', 'new-owner', 'migrated')`
    );
    await db.query(
      `INSERT INTO "${target}".identity_migration_map VALUES ('other-old', 'new-owner', 'skipped-duplicate')`
    );
    await db.query(`INSERT INTO "${source}".document_revisions
      SELECT tenant_id, 'other-old', document_id, version, content, content_digest, created_at
      FROM "${source}".document_revisions`);
    await expect(
      importLegacyDocumentHistory(db, { sourceSchema: source, targetSchema: target })
    ).rejects.toMatchObject({ code: 'unsafe_mapping' });
  });

  it('rolls back all three tables if a later foreign key fails', async () => {
    const db = await setup();
    await db.query(`UPDATE "${source}".document_proposals SET base_version = 9`);
    const options = { sourceSchema: source, targetSchema: target };
    const plan = await importLegacyDocumentHistory(db, options);
    await expect(
      importLegacyDocumentHistory(db, { ...options, mode: 'apply', planDigest: plan.planDigest })
    ).rejects.toMatchObject({ code: '23503' });
    expect(await count('document_revisions')).toBe(0);
    expect(await count('document_proposals')).toBe(0);
    expect(await count('document_receipts')).toBe(0);
  });
});
