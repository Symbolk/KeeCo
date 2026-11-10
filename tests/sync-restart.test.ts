import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyIdentitySqliteMigrations } from '@keeco/identity/portable';
import { SqliteDatabase } from '@keeco/storage';
import {
  AuthorityHandoffCoordinator,
  SqliteHandoffStore,
  SqliteSyncStateStore,
  buildManifest,
  cursorFor,
  type HandoffRecord,
  type SyncScope
} from '@keeco/session';

/**
 * S26: a plugin restart (or a duplicate "prepare" receipt) must not create a
 * second writable registry. Cursors, pending intents, tombstones and handoff
 * chains are read back from the one durable owner; the restarted plugin only
 * re-attaches to them. Source only; executed by A05 in the isolated gate.
 */

const scope: SyncScope = {
  tenantId: 't1',
  principal: { type: 'user', id: 'u1' },
  resourceKind: 'session',
  resourceId: 's1'
};

const NOW = new Date('2026-10-17T00:00:00.000Z');

let dir: string;
let db: SqliteDatabase;
let state: SqliteSyncStateStore;
let handoff: SqliteHandoffStore;

const open = async (): Promise<void> => {
  const next = await SqliteDatabase.open(join(dir, 'restart.db'));
  await applyIdentitySqliteMigrations(next);
  state = new SqliteSyncStateStore(next);
  await state.initialize();
  handoff = new SqliteHandoffStore(next);
  await handoff.initialize();
  db = next;
};

const handoffRecord = (transferId: string): HandoffRecord => ({
  transferId,
  tenantId: 't1',
  resourceKind: 'session',
  resourceId: 's1',
  source: { nodeId: 'device-a', epoch: 1 },
  target: { nodeId: 'device-b', epoch: 2 },
  epoch: 2,
  phase: 'requested',
  revision: 1,
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  freezingSince: null,
  finalCursor: null,
  finalRevision: null,
  manifest: null,
  snapshotDigest: null,
  prepared: null,
  sealed: null,
  activation: null,
  aborted: null,
  supersededBy: null
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'keeco-sync-restart-'));
  await open();
});

afterAll(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe('S26 sync state survives a plugin restart', () => {
  it('re-attaches to the same durable cursor, intent, tombstone and handoff chain', async () => {
    const bound = cursorFor(scope, { generation: '0', projection: 'session-v1' }, '100', '100|s1');
    expect(await state.commitCursor(scope, 'cp', null, bound, NOW)).toBe('committed');
    expect(
      await state.saveIntent('t1', {
        requestKey: 'r1',
        digest: 'sha256:one',
        resourceKind: 'session',
        resourceId: 's1',
        operation: 'upsert',
        payload: { title: 'queued offline' },
        createdAt: NOW.toISOString(),
        authorizationGeneration: '0'
      })
    ).toBe('saved');
    await state.recordTombstone({
      tenantId: 't1',
      resourceKind: 'session',
      resourceId: 's9',
      version: 'r3',
      deletedAt: NOW.toISOString(),
      expiresAt: '2027-01-15T00:00:00.000Z'
    });
    expect(await handoff.create(handoffRecord('x1'))).toBe('created');

    // Restart: close the file, reopen it and re-run the stores' initializers,
    // exactly as the worker profile does on process start.
    await db.close();
    await open();

    expect(await state.readCursor(scope, 'cp')).toBe(bound);
    expect((await state.findIntent('t1', 'r1'))?.digest).toBe('sha256:one');
    expect((await state.listOpenIntents('t1', 10)).map((row) => row.requestKey)).toEqual(['r1']);
    expect(
      (await state.listTombstones('t1', 'session', NOW.toISOString(), 10)).map(
        (row) => row.resourceId
      )
    ).toEqual(['s9']);
    expect(await state.authorizationGeneration('t1')).toBe('0');
    expect((await handoff.read('x1'))?.phase).toBe('requested');
  });

  it('keeps one authority for the intent and the chain after the restart', async () => {
    // Same requestKey with a different payload stays a conflict: the restarted
    // plugin cannot overwrite the queued fact.
    expect(
      await state.saveIntent('t1', {
        requestKey: 'r1',
        digest: 'sha256:two',
        resourceKind: 'session',
        resourceId: 's1',
        operation: 'upsert',
        payload: { title: 'other' },
        createdAt: NOW.toISOString(),
        authorizationGeneration: '0'
      })
    ).toBe('conflict');

    // A duplicate prepare receipt for the same transfer creates nothing.
    expect(await handoff.create({ ...handoffRecord('x1'), revision: 4 })).toBe('exists');
    expect((await handoff.read('x1'))?.revision).toBe(1);

    // Cursor CAS still compares against the pre-restart value.
    expect(await state.commitCursor(scope, 'cp', 'cursor-not-current', 'cursor-x', NOW)).toBe(
      'stale'
    );
    const current = (await state.readCursor(scope, 'cp'))!;
    expect(await state.commitCursor(scope, 'cp', current, 'cursor-next', NOW)).toBe('committed');
  });

  it('resumes a handoff chain after a restart without minting a second epoch (S10)', async () => {
    const first = new AuthorityHandoffCoordinator(handoff, {
      now: () => NOW,
      preparedTtlMs: 60_000
    });
    await first.request({
      transferId: 'x2',
      tenantId: 't1',
      resourceKind: 'session',
      resourceId: 's2',
      source: { nodeId: 'device-a', epoch: 0 },
      target: { nodeId: 'device-b', epoch: 0 }
    });
    await first.validate('x2');
    await first.freeze('x2');
    await first.snapshotReady('x2', {
      finalCursor: 'cursor-final',
      finalRevision: 3,
      manifest: buildManifest({
        entries: [],
        governance: { policyRevision: 1, source: 'owner' }
      })
    });
    await first.prepare('x2');

    // Crash/restart between prepare and seal: a fresh coordinator over the
    // same store must resume at the committed phase, not restart the chain.
    await db.close();
    await open();
    const resumed = new AuthorityHandoffCoordinator(handoff, {
      now: () => NOW,
      preparedTtlMs: 60_000
    });
    const sealed = await resumed.seal('x2');
    expect(sealed.record.phase).toBe('source-sealed');
    const activated = await resumed.activate('x2', sealed.proof);
    expect(activated.phase).toBe('target-active');
    expect(activated.activation?.epoch).toBe(1);
    const repeated = await resumed.activate('x2', sealed.proof);
    expect(repeated.activation?.epoch).toBe(1);
    expect(repeated.revision).toBe(activated.revision);
  });

  it('re-runs the initializers on a v2 database without replaying applied steps', async () => {
    // A05 restart report: the driver REFUSES a `migrate()` behind the recorded
    // version (`sqlite_domain_schema_newer_than_runtime`), and v2's ALTERs are
    // not re-runnable, so both steps must be gated on the recorded version.
    // An unguarded initializer threw here on every second boot.
    const replay = new SqliteSyncStateStore(db);
    await replay.initialize();
    expect(await replay.readCursor(scope, 'cp')).toBe('cursor-next');
    const recorded = await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
      'sync'
    ]);
    expect(Number(recorded.rows[0]?.['version'])).toBe(2);
  });
});
