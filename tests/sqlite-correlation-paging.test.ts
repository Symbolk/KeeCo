import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';

it('recovers a long Run through finite result batches while preserving every durable record', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-office-receipts-'));
  const db = await SqliteDatabase.open(join(directory, 'ledger.sqlite'));
  try {
    // Storage read contract only: no model behavior or admission is simulated.
    await db.query(`CREATE TABLE agent_call_correlations (
      run_id TEXT, call_id TEXT, attempt_id TEXT, runtime_call_id TEXT,
      provider_or_tool TEXT, kind TEXT, dispatch_state TEXT, writer_fence TEXT,
      intent_recorded_at TEXT, receipt_recorded_at TEXT, receipt TEXT, intent TEXT,
      PRIMARY KEY(run_id,call_id))`);
    const large = JSON.stringify({ request: 'x'.repeat(900 * 1024) });
    for (let i = 0; i < 20; i++)
      await db.query(
        'INSERT INTO agent_call_correlations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          'run',
          `call-${i}`,
          'attempt',
          null,
          'provider',
          'model',
          'completed',
          null,
          `2026-11-12T00:00:${String(i).padStart(2, '0')}Z`,
          '2026-11-12',
          '{"outcome":"succeeded","result":{}}',
          large
        ]
      );
    const ledger = new SqliteRunLedgerPort(db);
    expect((await ledger.loadCorrelations('run')).map((row) => row.callId)).toEqual(
      Array.from({ length: 20 }, (_, i) => `call-${i}`)
    );
    expect(await ledger.loadCorrelations('run', [])).toEqual([]);
    expect((await ledger.loadCorrelations('run', ['call-3'])).map((row) => row.callId)).toEqual([
      'call-3'
    ]);
    expect(
      await ledger.loadCorrelationsBatch([
        { runId: 'run', callId: 'call-2' },
        { runId: 'run', callId: 'call-2' }
      ])
    ).toHaveLength(1);
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('reads complete ordered event intervals beyond the result budget without importing later appends', async () => {
  const { readSqliteRuntimeEvents } =
    await import('../packages/plugin-platform/src/sqlite-runtime-events.js');
  const directory = await mkdtemp(join(tmpdir(), 'keeco-office-events-'));
  const db = await SqliteDatabase.open(join(directory, 'events.sqlite'));
  try {
    await db.query(
      'CREATE TABLE runtime_session_events (session_id TEXT, seq INTEGER, event TEXT, PRIMARY KEY(session_id,seq))'
    );
    for (let seq = 0; seq < 20; seq++)
      await db.query('INSERT INTO runtime_session_events VALUES (?, ?, ?)', [
        'session',
        seq,
        JSON.stringify({ seq, data: 'x'.repeat(900 * 1024) })
      ]);
    const rows = await readSqliteRuntimeEvents(db, 'session', 0, 19);
    expect(rows.map((row) => JSON.parse(row.event).seq)).toEqual(
      Array.from({ length: 19 }, (_, i) => i)
    );
    expect(await readSqliteRuntimeEvents(db, 'session', 5, 5)).toEqual([]);
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
