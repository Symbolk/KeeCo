import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { PgSessionStore } from '@keeco/session';
import { PgArtifactMetaStore } from '@keeco/artifacts';

/**
 * S16 cloud stamping rule — WRITTEN, NOT RUN (A05 runs it in the unified
 * isolated verification).
 *
 * The lagging watermark window is only provable when the column that orders the
 * sync stream is stamped by the same clock that supplies the read bound. On the
 * cloud host that clock is the database's: `sessions.updated_at` and
 * `artifacts.updated_at` must be written with `now()` (transaction start), never
 * with an application-supplied Date, because `commit - now() <=
 * transaction_timeout` while an app clock can skew against the database clock.
 *
 * These cases drive the real PG stores against a recording fake pool. They pin
 * the two things a static edit can break and a typecheck cannot see: that the
 * stamp is `now()` and that the parameter list still matches the placeholders
 * after the removed argument (a SQLite `?`/PG `$n` mismatch only fails at
 * runtime). They are deliberately dialect-message tests, not end-to-end: the
 * real PG suites run separately when `.local/test-database.yaml` exists.
 */

interface Call {
  readonly sql: string;
  readonly params: readonly unknown[];
}

const sessionRow = {
  id: 's1',
  tenant_id: 't1',
  workspace_id: 'w1',
  owner_type: 'human',
  owner_id: 'u1',
  lifecycle: 'open',
  title: 'T',
  title_source: 'requested',
  revision: 4,
  control_revision: 1,
  policy_revision: 1,
  stop_epoch: 1,
  dispatch_paused: false,
  main_run_id: null,
  next_input_seq: 1,
  next_event_seq: 1,
  created_at: new Date('2026-10-01T00:00:00Z'),
  updated_at: new Date('2026-10-01T00:00:01Z')
};

const artifactRow = {
  id: 'a1',
  tenant_id: 't1',
  name: 'n',
  media_type: 'text/plain',
  size_bytes: '0',
  digest: null,
  status: 'uploading',
  failure_reason: null,
  blob_key: null,
  created_by: 'u1',
  created_at: new Date('2026-10-01T00:00:00Z'),
  updated_at: new Date('2026-10-01T00:00:02Z'),
  deleted_at: null
};

/**
 * One recording Pool. `connect()` yields a client whose UPDATE/SELECT answers
 * are canned, so the store's CAS paths run end to end without a database.
 */
function recordingPool(): { pool: Pool; calls: Call[] } {
  const calls: Call[] = [];
  const record = (sql: string, params: readonly unknown[] = []): void => {
    calls.push({ sql, params });
  };
  const client = {
    query: async (sql: string, params: readonly unknown[] = []) => {
      record(sql, params);
      if (sql.startsWith('SELECT id FROM sessions')) return { rowCount: 1, rows: [{ id: 's1' }] };
      if (sql.startsWith('UPDATE sessions')) return { rowCount: 1, rows: [sessionRow] };
      return { rowCount: null, rows: [] };
    },
    release: () => undefined
  };
  const pool = {
    query: async (sql: string, params: readonly unknown[] = []) => {
      record(sql, params);
      if (sql.startsWith('INSERT INTO artifacts')) return { rowCount: 1, rows: [artifactRow] };
      if (sql.startsWith('UPDATE artifacts')) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    connect: async () => client
  };
  return { pool: pool as unknown as Pool, calls };
}

const sessionUpdate = (calls: readonly Call[]): Call => {
  const call = calls.find((entry) => entry.sql.startsWith('UPDATE sessions'));
  if (!call) throw new Error('no sessions UPDATE was issued');
  return call;
};

describe('PgSessionStore stamps sessions.updated_at from the database clock', () => {
  it('rename keeps title_source renumbered to $5 and drops the Date parameter', async () => {
    const { pool, calls } = recordingPool();
    const store = new PgSessionStore(pool);
    const outcome = await store.renameSession(
      { tenantId: 't1' },
      's1',
      'Renamed',
      3,
      new Date('2020-01-01T00:00:00Z'),
      'requested'
    );
    expect(outcome.outcome).toBe('renamed');
    const update = sessionUpdate(calls);
    expect(update.sql).toContain('updated_at = now()');
    expect(update.sql).toContain('title_source = $5');
    expect(update.sql).not.toMatch(/updated_at = \$\d/);
    expect(update.params).toEqual(['s1', 't1', 3, 'Renamed', 'requested']);
  });

  it('lifecycle CAS drops the trailing Date parameter entirely', async () => {
    const { pool, calls } = recordingPool();
    const store = new PgSessionStore(pool);
    const outcome = await store.setLifecycle(
      { tenantId: 't1' },
      's1',
      'tombstoned',
      3,
      new Date('2020-01-01T00:00:00Z')
    );
    expect(outcome.outcome).toBe('updated');
    const update = sessionUpdate(calls);
    expect(update.sql).toContain('updated_at = now()');
    expect(update.sql).not.toMatch(/\$5/);
    expect(update.params).toEqual(['s1', 't1', 3, 'tombstoned']);
  });

  it('stop-epoch bump renumbers dispatch_paused to $4', async () => {
    const { pool, calls } = recordingPool();
    const store = new PgSessionStore(pool);
    const outcome = await store.bumpStopEpoch(
      { tenantId: 't1' },
      's1',
      0,
      new Date('2020-01-01T00:00:00Z'),
      true
    );
    expect(outcome.outcome).toBe('bumped');
    const update = sessionUpdate(calls);
    expect(update.sql).toContain('updated_at = now()');
    expect(update.sql).toContain('dispatch_paused = $4');
    expect(update.params).toEqual(['s1', 't1', 0, true]);
  });
});

describe('PgArtifactMetaStore stamps artifacts.updated_at from the database clock', () => {
  it('insert binds contiguous parameters and stamps updated_at with the database clock', async () => {
    const { pool, calls } = recordingPool();
    const store = new PgArtifactMetaStore(pool);
    const appNow = new Date('2020-01-01T00:00:00Z');
    const record = await store.insert(
      {
        id: 'a1',
        tenantId: 't1',
        name: 'n',
        mediaType: 'text/plain',
        sizeBytes: 0,
        digest: null,
        status: 'uploading',
        failureReason: null,
        blobKey: null,
        createdBy: 'u1',
        createdAt: appNow,
        updatedAt: appNow,
        deletedAt: null
      },
      null
    );
    expect(record?.updatedAt).toEqual(artifactRow.updated_at);
    const insert = calls.find((entry) => entry.sql.startsWith('INSERT INTO artifacts'));
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain('now()');
    // Positional, not a blanket "$13 and up" ban: columns appended after
    // `updated_at` (deleted_at today, more later) legitimately bind params past
    // the stamp. What S16 needs is that the value aligned with `updated_at` is
    // exactly the database clock, and that no caller Date is bound at all.
    const columns = /INSERT INTO artifacts \(([\s\S]*?)\)\s*VALUES/
      .exec(insert!.sql)![1]!
      .split(',')
      .map((column) => column.trim());
    const values = /VALUES\s*\(([\s\S]*?)\)\s*ON CONFLICT/
      .exec(insert!.sql)![1]!
      .split(',')
      .map((value) => value.trim());
    expect(values).toHaveLength(columns.length);
    expect(values[columns.indexOf('updated_at')]).toBe('now()');
    expect(values.filter((value) => value !== 'now()')).toEqual(
      insert!.params.map((_, index) => `$${index + 1}`)
    );
    expect(insert!.params).not.toContain(appNow);
  });

  it('status update keeps the dynamic columns contiguous after now()', async () => {
    const { pool, calls } = recordingPool();
    const store = new PgArtifactMetaStore(pool);
    const appNow = new Date('2020-01-01T00:00:00Z');
    const ok = await store.updateStatus(
      't1',
      'a1',
      { status: 'deleted', deletedAt: appNow },
      appNow
    );
    expect(ok).toBe(true);
    const update = calls.find((entry) => entry.sql.startsWith('UPDATE artifacts'));
    expect(update).toBeDefined();
    expect(update!.sql).toContain('updated_at=now()');
    expect(update!.sql).toContain('deleted_at=$4');
    expect(update!.params).toEqual(['t1', 'a1', 'deleted', appNow]);
  });
});
