/**
 * F02 (§28): cross-process run-claim exclusivity on the REAL PostgreSQL
 * ledger. WRITTEN, NOT RUN — the unified verification phase (§28.10) executes
 * these against `.local/test-database.yaml` (skips silently without it, the
 * repo convention for *.pg.test.ts).
 *
 * What this proves, at the durable rows rather than in-process maps:
 * - F02.2 — the legacy loop's SQL exclusion: claimDispatch, listActiveRunIds
 *   and recoverExpired never see a run sealed `execution_kind = 'harness'` or a
 *   run with an agent_session_mappings row (live OR released).
 * - F02.1 — PgRunLedgerPort.claimQueuedRun's one-transaction semantics: the
 *   legal pending → running transition with its `run.started` event, the five
 *   typed refusals, the writer-conflict ROLLBACK leaving the run untouched,
 *   the takeover demoting the dead holder's in-flight intents to
 *   external-unknown, and settleBridgedRun blocking on exactly that state.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AgentRunService,
  LocalTrustedTarget,
  PgRunStore,
  ScriptedModelAdapter,
  builtinTestCapabilities,
  type ModelClient
} from '@keeco/agent-runtime';
import { PgRunLedgerPort } from '@keeco/plugin-platform';

const configPath = resolve('.local/test-database.yaml');
const schema = `f02claim_${randomUUID().replaceAll('-', '').slice(0, 12)}`;

const _T0 = new Date('2026-09-28T00:00:00Z');
const CLAIM_INPUT = {
  tenantId: 'tenant-f02',
  conversationId: 'conv-f02',
  publicationId: 'sha256:' + 'a'.repeat(64),
  generationId: 'gen-f02',
  createdAt: new Date().toISOString()
};

/** A minimal service over the PG store (legacy or dsh-sealing). */
function makeService(
  store: PgRunStore,
  defaultExecutionKind?: (info: {
    binding: import('@keeco/agent-runtime').ExecutionBinding | null;
  }) => 'harness' | 'legacy'
): AgentRunService {
  return new AgentRunService({
    store,
    targets: [
      new LocalTrustedTarget(
        new ScriptedModelAdapter([{ content: 'f02-reply', toolCalls: [] }]),
        builtinTestCapabilities()
      )
    ],
    authority: 'f02-test',
    scope: { tenantId: 'tenant-f02', workspaceId: 'ws-f02' },
    workerId: 'w-f02',
    leaseTtlMs: 60_000,
    ...(defaultExecutionKind ? { defaultExecutionKind } : {})
  });
}

/** A never-settling model client — keeps one attempt durably in-flight. */
const hangingClient: ModelClient = {
  id: 'f02-hang',
  generate: () => new Promise<never>(() => {})
};

describe.skipIf(!existsSync(configPath))('F02 run-claim exclusivity (PostgreSQL)', () => {
  let pool: Pool;
  let store: PgRunStore;
  let ledger: PgRunLedgerPort;

  beforeAll(async () => {
    const loaded = await loadConfig(configPath);
    if (!loaded.database) throw new Error('Integration database is not configured');
    pool = createPool({ ...loaded.database, schema, maxConnections: 3 }, () => undefined);
    await migrate(pool, resolve('migrations'), schema);
    store = new PgRunStore(pool);
    ledger = new PgRunLedgerPort(pool, { leaseMs: 30_000 });
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await pool.end().catch(() => undefined);
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE workflow_runtime_waits, workflow_effect_resolutions, agent_executions, agent_execution_plugin_pins, agent_runs, agent_tasks,
       agent_calls, agent_attempts, agent_checkpoints, agent_run_events, agent_outbox,
       agent_session_mappings, agent_call_correlations, agent_run_inputs, agent_import_records`
    );
  });

  it('F02.1: a dsh-sealed submission stays pending — the seal is durable and skips initializeRun', async () => {
    const service = makeService(store, () => 'harness');
    const submitted = await service.submit({ prompt: 'f02 sealed', idempotencyKey: 'f02-seal' });
    if (submitted.outcome !== 'created') throw new Error('f02: submit failed');
    const run = await store.getRun(submitted.run.id);
    expect(run?.status).toBe('pending');
    expect(run?.executionKind).toBe('harness');
    const events = await pool.query<{ type: string }>(
      'SELECT type FROM agent_run_events WHERE run_id = $1',
      [run!.id]
    );
    expect(events.rows.map((row) => row.type)).not.toContain('run.started');
    // The legacy twin transitions immediately (initializeRun parity).
    const legacyService = makeService(store, () => 'legacy');
    const legacySubmitted = await legacyService.submit({
      prompt: 'f02 legacy',
      idempotencyKey: 'f02-legacy'
    });
    if (legacySubmitted.outcome !== 'created') throw new Error('f02: legacy submit failed');
    const legacyRun = await store.getRun(legacySubmitted.run.id);
    expect(legacyRun?.status).toBe('running');
    expect(legacyRun?.executionKind).toBe('legacy');
  });

  it('F02.2: claimDispatch serves the unmapped legacy run and never the mapped or dsh-sealed one', async () => {
    const legacyService = makeService(store, () => 'legacy');
    const dshService = makeService(store, () => 'harness');
    const plain = await legacyService.submit({ prompt: 'plain', idempotencyKey: 'f02-plain' });
    const sealed = await dshService.submit({ prompt: 'sealed', idempotencyKey: 'f02-sealed' });
    const bridged = await legacyService.submit({
      prompt: 'bridged',
      idempotencyKey: 'f02-bridged'
    });
    if (
      plain.outcome !== 'created' ||
      sealed.outcome !== 'created' ||
      bridged.outcome !== 'created'
    )
      throw new Error('f02: submissions failed');
    // The bridged twin started legacy (running + outbox) and was later mapped:
    // the durable mapping row alone must retire it from the old loop, even
    // RELEASED — a bridged run never falls back.
    await pool.query(
      `INSERT INTO agent_session_mappings
         (tenant_id, conversation_id, run_id, runtime_session_id, publication_id, generation_id,
          writer_fence, created_at, updated_at, released_at)
       VALUES ('tenant-f02', 'conv-f02', $1, 'sess-f02-bridged', $2, 'gen-f02', 'fence:released', now(), now(), now())`,
      [bridged.run.id, CLAIM_INPUT.publicationId]
    );
    const claimed = await store.claimDispatch({
      workerId: 'w-f02',
      leaseTtlMs: 60_000,
      now: new Date()
    });
    // Exactly the unmapped legacy run is claimable.
    expect(claimed?.run.id).toBe(plain.run.id);
    const again = await store.claimDispatch({
      workerId: 'w-f02',
      leaseTtlMs: 60_000,
      now: new Date()
    });
    expect(again).toBeNull();
    // listActiveRunIds excludes both the sealed and the mapped run.
    const active = await store.listActiveRunIds(50);
    expect(active).toContain(plain.run.id);
    expect(active).not.toContain(sealed.run.id);
    expect(active).not.toContain(bridged.run.id);
  });

  it('F02.2: recoverExpired reclaims an expired legacy lease and never a mapped run', async () => {
    // Two runs whose model calls never settle, so both attempts sit durably
    // in-flight on expiring leases — the mapped one must never be recovered
    // by the legacy loop, the unmapped control must be.
    const hangStore = new PgRunStore(pool);
    const makeHangService = () =>
      new AgentRunService({
        store: new PgRunStore(pool),
        targets: [new LocalTrustedTarget(hangingClient, builtinTestCapabilities())],
        authority: 'f02-test',
        scope: { tenantId: 'tenant-f02', workspaceId: 'ws-f02' },
        workerId: 'w-f02',
        leaseTtlMs: 60_000
      });
    const hangService = makeHangService();
    const controlService = makeHangService();
    const submitted = await hangService.submit({ prompt: 'hang', idempotencyKey: 'f02-hang' });
    if (submitted.outcome !== 'created') throw new Error('f02: hang submit failed');
    const controlSubmitted = await controlService.submit({
      prompt: 'ctl',
      idempotencyKey: 'f02-ctl-run'
    });
    if (controlSubmitted.outcome !== 'created') throw new Error('f02: control submit failed');
    // The dispatch passes run in the background: their model calls never
    // settle (that is the point), so the attempt rows are polled for.
    void hangService.dispatchAll();
    void controlService.dispatchAll();
    for (const runId of [submitted.run.id, controlSubmitted.run.id]) {
      for (let i = 0; i < 200; i++) {
        const attempt = await pool.query<{ count: string }>(
          'SELECT count(*) AS count FROM agent_attempts WHERE run_id = $1',
          [runId]
        );
        if (Number(attempt.rows[0]?.count) > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }
    // Both attempts now sit on expired leases.
    await pool.query(`UPDATE agent_attempts SET lease_expires_at = now() - interval '1 hour'`);
    // The mapped run's expired attempt is NOT recoverable by the legacy loop.
    await pool.query(
      `INSERT INTO agent_session_mappings
         (tenant_id, conversation_id, run_id, runtime_session_id, publication_id, generation_id,
          writer_fence, created_at, updated_at)
       VALUES ('tenant-f02', 'conv-f02', $1, 'sess-f02-hang', $2, 'gen-f02', 'fence:live', now(), now())`,
      [submitted.run.id, CLAIM_INPUT.publicationId]
    );
    const recovered = await hangStore.recoverExpired({ now: new Date(), limit: 50 });
    const recoveredIds = recovered.map((action) => action.runId);
    expect(recoveredIds).toContain(controlSubmitted.run.id);
    expect(recoveredIds).not.toContain(submitted.run.id);
  });

  it('F02.1: claimQueuedRun transitions pending → running with the run.started event, exactly once', async () => {
    const dshService = makeService(store, () => 'harness');
    const submitted = await dshService.submit({ prompt: 'claim', idempotencyKey: 'f02-claim' });
    if (submitted.outcome !== 'created') throw new Error('f02: claim submit failed');
    const claim = await ledger.claimQueuedRun(
      { ...CLAIM_INPUT, runId: submitted.run.id, runtimeSessionId: 'sess-f02-claim' },
      { leaseMs: 30_000 }
    );
    expect(claim).toMatchObject({ claimed: true, transitioned: true });
    if (!claim.claimed) throw new Error('unreachable');
    expect(claim.fence).toMatch(/^fence:/);
    const run = await store.getRun(submitted.run.id);
    expect(run?.status).toBe('running');
    const events = await pool.query<{ type: string }>(
      'SELECT type FROM agent_run_events WHERE run_id = $1 ORDER BY event_seq',
      [submitted.run.id]
    );
    expect(events.rows.map((row) => row.type)).toContain('run.started');
    // A second claim while the lease is live refuses on the fence, and the
    // run row is untouched (the writer-conflict ROLLBACK).
    const second = await ledger.claimQueuedRun(
      { ...CLAIM_INPUT, runId: submitted.run.id, runtimeSessionId: 'sess-f02-claim' },
      { leaseMs: 30_000 }
    );
    expect(second).toMatchObject({ claimed: false, reason: 'writer-conflict' });
    if (!second.claimed) expect(second.currentFence).toBe(claim.fence);
    const afterSecond = await store.getRun(submitted.run.id);
    expect(afterSecond?.status).toBe('running');
    const eventsAfter = await pool.query<{ count: string }>(
      'SELECT count(*) AS count FROM agent_run_events WHERE run_id = $1 AND type = $2',
      [submitted.run.id, 'run.started']
    );
    expect(Number(eventsAfter.rows[0]?.count)).toBe(1);
  });

  it('F02.1: the five typed refusals decide on durable facts', async () => {
    await expect(
      ledger.claimQueuedRun({ ...CLAIM_INPUT, runId: 'run-missing', runtimeSessionId: 's' })
    ).resolves.toMatchObject({ claimed: false, reason: 'not-found' });
    const dshService = makeService(store, () => 'harness');
    const terminal = await dshService.submit({ prompt: 't', idempotencyKey: 'f02-terminal' });
    if (terminal.outcome !== 'created') throw new Error('f02: terminal submit failed');
    await pool.query(`UPDATE agent_runs SET status = 'failed' WHERE id = $1`, [terminal.run.id]);
    await expect(
      ledger.claimQueuedRun({ ...CLAIM_INPUT, runId: terminal.run.id, runtimeSessionId: 's-t' })
    ).resolves.toMatchObject({ claimed: false, reason: 'terminal' });
    const sealedOther = await dshService.submit({ prompt: 's', idempotencyKey: 'f02-sealother' });
    if (sealedOther.outcome !== 'created') throw new Error('f02: seal submit failed');
    // The seal needs a real publication row (0131 FK on
    // agent_runs.composition_publication_id); seeded the same way
    // p08-publication-roles-diagnostics seeds its synthetic publications.
    const otherPublication = 'sha256:' + 'b'.repeat(64);
    await pool.query(
      `INSERT INTO plugin_composition_publications (publication_id, profile)
       VALUES ($1::text, jsonb_build_object('publicationId', $1::text))`,
      [otherPublication]
    );
    await pool.query(`UPDATE agent_runs SET composition_publication_id = $2 WHERE id = $1`, [
      sealedOther.run.id,
      otherPublication
    ]);
    await expect(
      ledger.claimQueuedRun({ ...CLAIM_INPUT, runId: sealedOther.run.id, runtimeSessionId: 's-s' })
    ).resolves.toMatchObject({
      claimed: false,
      reason: 'wrong-publication',
      sealedPublicationId: 'sha256:' + 'b'.repeat(64)
    });
    // A mapping-less advancing run belongs to the legacy loop (I-12).
    const advancing = await dshService.submit({ prompt: 'a', idempotencyKey: 'f02-advancing' });
    if (advancing.outcome !== 'created') throw new Error('f02: advancing submit failed');
    await pool.query(`UPDATE agent_runs SET status = 'running' WHERE id = $1`, [advancing.run.id]);
    await expect(
      ledger.claimQueuedRun({ ...CLAIM_INPUT, runId: advancing.run.id, runtimeSessionId: 's-a' })
    ).resolves.toMatchObject({ claimed: false, reason: 'already-advancing' });
    // A live foreign mapping refuses the claim AND leaves a pending run
    // pending — the transition never half-commits.
    const liveFence = await dshService.submit({ prompt: 'l', idempotencyKey: 'f02-live-fence' });
    if (liveFence.outcome !== 'created') throw new Error('f02: live submit failed');
    const foreign = await ledger.claimWriter({
      ...CLAIM_INPUT,
      runId: liveFence.run.id,
      runtimeSessionId: 's-live'
    });
    expect(foreign.claimed).toBe(true);
    await expect(
      ledger.claimQueuedRun({ ...CLAIM_INPUT, runId: liveFence.run.id, runtimeSessionId: 's-live' })
    ).resolves.toMatchObject({
      claimed: false,
      reason: 'writer-conflict',
      currentFence: foreign.fence
    });
    const stillPending = await store.getRun(liveFence.run.id);
    expect(stillPending?.status).toBe('pending');
  });

  it('F02.6: takeover demotes the dead holder intents to external-unknown and blocks settlement until reconciled', async () => {
    const dshService = makeService(store, () => 'harness');
    const submitted = await dshService.submit({ prompt: 'tk', idempotencyKey: 'f02-takeover' });
    if (submitted.outcome !== 'created') throw new Error('f02: takeover submit failed');
    const sessionId = 'sess-f02-takeover';
    const first = await ledger.claimQueuedRun(
      { ...CLAIM_INPUT, runId: submitted.run.id, runtimeSessionId: sessionId },
      { leaseMs: 30_000 }
    );
    if (!first.claimed) throw new Error('f02: first claim failed');
    const ownership = {
      tenantId: CLAIM_INPUT.tenantId,
      conversationId: CLAIM_INPUT.conversationId,
      runId: submitted.run.id,
      runtimeSessionId: sessionId,
      publicationId: CLAIM_INPUT.publicationId,
      generationId: CLAIM_INPUT.generationId,
      writerFence: first.fence,
      createdAt: CLAIM_INPUT.createdAt
    };
    const begin = await ledger.beginDispatch({
      ownership,
      callId: 'call-f02-dead',
      attemptId: 'attempt-f02-dead',
      providerOrTool: 'echo',
      kind: 'model'
    });
    expect(begin.state).toBe('new');
    // The holder dies without settling; the next holder takes over.
    await ledger.releaseWriter({
      runId: submitted.run.id,
      runtimeSessionId: sessionId,
      writerFence: first.fence
    });
    const second = await ledger.claimQueuedRun(
      { ...CLAIM_INPUT, runId: submitted.run.id, runtimeSessionId: sessionId },
      { leaseMs: 30_000 }
    );
    expect(second).toMatchObject({ claimed: true, transitioned: false });
    if (!second.claimed) throw new Error('unreachable');
    // The dead holder's unsettled intent is unknowable, not retryable…
    const demoted = await pool.query<{ dispatch_state: string }>(
      'SELECT dispatch_state FROM agent_call_correlations WHERE run_id = $1 AND call_id = $2',
      [submitted.run.id, 'call-f02-dead']
    );
    expect(demoted.rows[0]?.dispatch_state).toBe('external-unknown');
    // …and settlement blocks on exactly that until it is reconciled.
    await expect(
      ledger.settleBridgedRun(submitted.run.id, {
        output: null,
        failureCode: 'bridge_settled_failed',
        writerFence: second.fence
      })
    ).resolves.toMatchObject({ settled: false, blocked: 'external-unknown' });
    // The old fence cannot settle either — the hold is gone.
    await expect(
      ledger.settleBridgedRun(submitted.run.id, {
        output: null,
        failureCode: 'bridge_settled_failed',
        writerFence: first.fence
      })
    ).resolves.toMatchObject({ settled: false, blocked: 'writer-lost' });
  });

  it('F02.6: settlement projects the last durable receipt — receipts are success, quiescence alone is failure', async () => {
    const dshService = makeService(store, () => 'harness');
    const submitted = await dshService.submit({ prompt: 'st', idempotencyKey: 'f02-settle' });
    if (submitted.outcome !== 'created') throw new Error('f02: settle submit failed');
    const sessionId = 'sess-f02-settle';
    const claim = await ledger.claimQueuedRun(
      { ...CLAIM_INPUT, runId: submitted.run.id, runtimeSessionId: sessionId },
      { leaseMs: 30_000 }
    );
    if (!claim.claimed) throw new Error('f02: settle claim failed');
    // No receipts at all: idle quiescence is NOT success (R01.4/R04.8).
    await expect(
      ledger.settleBridgedRun(submitted.run.id, {
        output: null,
        failureCode: 'bridge_settled_failed',
        writerFence: claim.fence
      })
    ).resolves.toMatchObject({ settled: true, outcome: 'failed' });
    const failed = await store.getRun(submitted.run.id);
    expect(failed?.status).toBe('failed');
    expect(failed?.failure?.code).toBe('bridge_settled_failed');
    // The receipt-driven twin: one completed model receipt settles succeeded
    // with the receipt's text as the run output.
    const twin = await dshService.submit({ prompt: 'st2', idempotencyKey: 'f02-settle2' });
    if (twin.outcome !== 'created') throw new Error('f02: twin submit failed');
    const twinClaim = await ledger.claimQueuedRun(
      { ...CLAIM_INPUT, runId: twin.run.id, runtimeSessionId: 'sess-f02-settle2' },
      { leaseMs: 30_000 }
    );
    if (!twinClaim.claimed) throw new Error('f02: twin claim failed');
    await ledger.beginDispatch({
      ownership: {
        tenantId: CLAIM_INPUT.tenantId,
        conversationId: CLAIM_INPUT.conversationId,
        runId: twin.run.id,
        runtimeSessionId: 'sess-f02-settle2',
        publicationId: CLAIM_INPUT.publicationId,
        generationId: CLAIM_INPUT.generationId,
        writerFence: twinClaim.fence,
        createdAt: CLAIM_INPUT.createdAt
      },
      callId: 'call-f02-receipt',
      attemptId: 'attempt-f02-receipt',
      providerOrTool: 'echo',
      kind: 'model'
    });
    await ledger.recordReceipt(
      {
        runId: twin.run.id,
        callId: 'call-f02-receipt',
        attemptId: 'attempt-f02-receipt',
        providerOrTool: 'echo',
        kind: 'model',
        writerFence: twinClaim.fence
      },
      { outcome: 'succeeded', result: { text: 'f02 settled output' } }
    );
    await expect(
      ledger.settleBridgedRun(twin.run.id, {
        output: null,
        failureCode: 'bridge_settled_failed',
        writerFence: twinClaim.fence
      })
    ).resolves.toMatchObject({ settled: true, outcome: 'succeeded' });
    const succeeded = await store.getRun(twin.run.id);
    expect(succeeded?.status).toBe('succeeded');
    expect(succeeded?.output).toBe('f02 settled output');
  });
});
