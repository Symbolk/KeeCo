import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
// Pending A01 export requests (same note as the other personal-local
// suites): deep-src imports until the sessions service index exports land.
import { SqliteRunStore } from '../packages/agent-runtime/src/store/sqlite.js';
import { AgentRunService } from '../packages/agent-runtime/src/service.js';
import type { DriverPatch } from '../packages/agent-runtime/src/store/port.js';
import { SqliteDelegationInboxStore } from '../packages/plugins/src/builtin/sessions/service/src/delegation-inbox-sqlite.js';
import {
  RemoteDelegationService,
  correlationDigest
} from '../packages/plugins/src/builtin/sessions/service/src/delegation-remote.js';
import { createAgentRunDelegationExecution } from '../packages/plugins/src/builtin/sessions/service/src/delegation-execution-agentrun.js';
import type {
  DelegationOrderIdentity,
  DelegationOrderPayload
} from '../packages/plugins/src/builtin/sessions/service/src/delegation-inbox.js';
// A03's real quota ledger — the sealed budgetReference ('resv-1') must be
// FUNDED at admit time, exactly as the production composition wires it.
import { MemoryBudgetReservations } from '../packages/quota/src/reservations.js';

// SQLite has no server clock — the host clock IS the ledger clock (T09
// lesson), so every timestamp handed to the store comes from the same
// mutable epoch the assertions reason about.
const T0 = new Date();

describe('remote delegation execution over the real agent-runtime ledger', () => {
  let directory: string;
  let database: SqliteDatabase;
  let store: SqliteRunStore;
  let service: AgentRunService;
  let port: ReturnType<typeof createAgentRunDelegationExecution>;
  let budget: MemoryBudgetReservations;
  let nowMs: number;

  const order = (overrides: Partial<DelegationOrderPayload> = {}): DelegationOrderPayload => ({
    taskPrompt: 'summarize the quarterly report',
    resultSchema: { type: 'object' },
    context: { taskPrompt: 'summarize the quarterly report', inputs: {} },
    authorityCeiling: null,
    hardDeadline: T0.getTime() + 60_000,
    budgetReference: 'resv-1',
    materials: null,
    materialsDigest: 'sha256:materials-1',
    sessionRef: 'sess_cloud_1',
    delegationRef: 'del_e1',
    ...overrides
  });
  const submitOrder = (payload: ReturnType<typeof order>, orderKey = 'delegation:del_e1') => ({
    orderKey,
    tenantId: 'tenant-a',
    taskPrompt: payload.taskPrompt,
    resultSchema: payload.resultSchema,
    context: payload.context,
    authorityCeiling: payload.authorityCeiling,
    hardDeadline: payload.hardDeadline,
    receivedAt: T0.getTime(),
    budgetReference: payload.budgetReference,
    materials: payload.materials,
    materialsDigest: payload.materialsDigest,
    sessionRef: payload.sessionRef,
    delegationRef: payload.delegationRef
  });
  const identity = (overrides: Partial<DelegationOrderIdentity> = {}): DelegationOrderIdentity => ({
    orderKey: 'delegation:del_e1',
    initiatorScope: 'cloud:tenant-9',
    initiatorSeq: 7,
    orderDigest: 'sha256:order-1',
    ...overrides
  });

  /** Drive one optimistic driver step (pending→running→terminal). */
  const drive = async (runId: string, patch: DriverPatch) => {
    const run = await store.getRun(runId);
    if (!run) throw new Error(`run missing: ${runId}`);
    const next = await store.advanceDriver(runId, run.driverVersion, patch, new Date(nowMs));
    if (!next) throw new Error(`driver version conflict on ${runId}`);
    return next;
  };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-delegation-exec-'));
    database = await SqliteDatabase.open(join(directory, 'target.db'));
    store = await SqliteRunStore.open(database);
    service = new AgentRunService({
      store,
      targets: [],
      // The fixture IS the desktop-host target: delegated runs are sealed
      // `harness` (personal-local.ts passes the same kind when the host has a
      // vault), so submit leaves the row pending and the test's drive() plays
      // the bridge claim. A bare legacy service would run initializeRun at
      // submit, entangle the port assertions with a second execution loop and
      // cancel a run that already has dispatched work — that is the legacy
      // single-loop path, not the target-side contract under test here.
      defaultExecutionKind: () => 'harness' as const,
      authority: 'edge-delegation-test',
      scope: { tenantId: 'tenant-a', workspaceId: 'ws-a' },
      now: () => new Date(nowMs)
    });
    nowMs = T0.getTime();
    port = createAgentRunDelegationExecution({
      service,
      store,
      now: () => new Date(nowMs)
    });
    // The default order seals budgetReference 'resv-1'; the initiator side
    // reserves it under the DETERMINISTIC identity before the wire, so the
    // target fixture seeds exactly that funded reservation (R16/R24).
    budget = new MemoryBudgetReservations();
    expect(
      await budget.reserve({
        id: 'resv-1',
        tenantId: 'tenant-a',
        bucket: 'delegation',
        limit: 1000,
        amount: 100,
        windowMs: 60_000
      })
    ).toBe(true);
  });

  afterEach(async () => {
    try {
      await database.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('maps the order key onto the ledger idempotency key (R01 at the boundary)', async () => {
    const first = await port.submit(submitOrder(order()));
    expect(first).toMatchObject({ outcome: 'submitted' });
    if (first.outcome !== 'submitted') throw new Error('unreachable');
    // The crash-window replay submits AGAIN — the ledger answers duplicate:
    // same run, no second model plan.
    const replay = await port.submit(submitOrder(order()));
    expect(replay).toEqual({ outcome: 'submitted', runId: first.runId });
    // A divergent payload under the same key is a conflict (R07's second
    // wall — the inbox digest guard normally catches this first).
    const conflict = await port.submit(
      submitOrder(order({ taskPrompt: 'a different task entirely' }))
    );
    expect(conflict).toEqual({ outcome: 'refused', reason: 'order_conflict' });
  });

  it('inspects and loads results from ledger facts', async () => {
    const submitted = await port.submit(submitOrder(order()));
    if (submitted.outcome !== 'submitted') throw new Error('unreachable');
    const runId = submitted.runId;
    expect(await port.inspect(runId)).toEqual({ status: 'live', phase: 'pending' });
    await drive(runId, { status: 'running' });
    const output = JSON.stringify({ summary: 'done', pages: 3 });
    await drive(runId, { status: 'succeeded', output });
    expect(await port.inspect(runId)).toEqual({
      status: 'succeeded',
      outputDigest: correlationDigest(output)
    });
    expect(await port.loadResult(runId)).toEqual({ summary: 'done', pages: 3 });
    // Plain-text output survives as itself (model output may be prose).
    const second = await port.submit(submitOrder(order(), 'delegation:del_e2'));
    if (second.outcome !== 'submitted') throw new Error('unreachable');
    await drive(second.runId, { status: 'running' });
    await drive(second.runId, { status: 'succeeded', output: 'plain prose' });
    expect(await port.loadResult(second.runId)).toBe('plain prose');
    // A run that never succeeded answers null — the retention window itself
    // is the facade's business, not the port's.
    expect(await port.loadResult(runId.slice(0, -1) + 'x')).toBeNull();
  });

  it('reports cancel as requested-vs-terminal facts', async () => {
    expect(await port.cancel('run_missing')).toEqual({ outcome: 'terminal', status: 'missing' });
    const pending = await port.submit(submitOrder(order()));
    if (pending.outcome !== 'submitted') throw new Error('unreachable');
    // No dispatched attempts: the ledger cancels outright (undispatched
    // intents drop; the port reports the terminal fact).
    expect(await port.cancel(pending.runId)).toEqual({ outcome: 'terminal', status: 'canceled' });
    const done = await port.submit(submitOrder(order(), 'delegation:del_e3'));
    if (done.outcome !== 'submitted') throw new Error('unreachable');
    await drive(done.runId, { status: 'running' });
    await drive(done.runId, { status: 'succeeded', output: '{"ok":true}' });
    expect(await port.cancel(done.runId)).toEqual({ outcome: 'terminal', status: 'succeeded' });
  });

  it('answers unavailable when the ledger cannot answer, durably through the facade', async () => {
    const broken = createAgentRunDelegationExecution({
      service: {
        submit: async () => {
          throw new Error('ledger down');
        }
      },
      store
    });
    expect(await broken.submit(submitOrder(order()))).toEqual({ outcome: 'unavailable' });
    const inbox = new SqliteDelegationInboxStore(database);
    await inbox.initialize();
    const facade = new RemoteDelegationService({
      inbox,
      execution: broken,
      budget,
      now: () => new Date(nowMs)
    });
    const result = await facade.receiveOrder('tenant-a', identity(), order());
    expect(result).toMatchObject({
      kind: 'rejected',
      receipt: { state: 'rejected', rejectReason: 'execution_unavailable' }
    });
  });

  it('runs the 06a vertical: inbox + facade + real ledger end to end', async () => {
    const inbox = new SqliteDelegationInboxStore(database);
    await inbox.initialize();
    const facade = new RemoteDelegationService({
      inbox,
      execution: port,
      budget,
      retentionMs: 5000,
      now: () => new Date(nowMs)
    });
    const accepted = await facade.receiveOrder('tenant-a', identity(), order());
    expect(accepted.kind).toBe('created');
    if (accepted.kind !== 'created') throw new Error('unreachable');
    expect(accepted.receipt.state).toBe('accepted');
    const runId = accepted.receipt.runId!;
    // Initiator retry after losing the receipt: the SAME real run answers.
    const replay = await facade.receiveOrder('tenant-a', identity(), order());
    expect(replay).toMatchObject({
      kind: 'receipt',
      receipt: { state: 'accepted', runId }
    });
    // The run settles in the ledger; convergence carries it into the inbox.
    await drive(runId, { status: 'running' });
    const output = JSON.stringify({ summary: 'quarterly done' });
    await drive(runId, { status: 'succeeded', output });
    expect(await facade.converge('tenant-a', 10)).toEqual([
      { orderKey: 'delegation:del_e1', outcome: 'settled' }
    ]);
    const receipt = await facade.readReceipt('tenant-a', 'delegation:del_e1');
    expect(receipt).toMatchObject({
      state: 'completed',
      resultDigest: correlationDigest(output),
      resultRetainedUntil: nowMs + 5000
    });
    expect(await facade.readResult('tenant-a', 'delegation:del_e1')).toEqual({
      summary: 'quarterly done'
    });
    nowMs += 6000;
    expect(await facade.readResult('tenant-a', 'delegation:del_e1')).toBeNull();
    expect(await facade.readReceipt('tenant-a', 'delegation:del_e1')).toMatchObject({
      state: 'result_expired'
    });
  });

  it('settles a canceled run as a failed order with the cancel facts preserved', async () => {
    const inbox = new SqliteDelegationInboxStore(database);
    await inbox.initialize();
    const facade = new RemoteDelegationService({
      inbox,
      execution: port,
      budget,
      now: () => new Date(nowMs)
    });
    // Barrier before submit: no run ever exists (R17).
    await inbox.receiveOrder('tenant-a', identity(), order(), new Date(nowMs));
    expect(await facade.receiveCancel('tenant-a', 'delegation:del_e1')).toMatchObject({
      outcome: 'barred',
      receipt: { state: 'cancel_barred', runId: null }
    });
    // Cancel after accept: the inbox moves to canceling, the ledger cancels
    // the undispatched run, convergence settles the order from those facts.
    const fresh = identity({ orderKey: 'delegation:del_e2', initiatorSeq: 8 });
    const accepted = await facade.receiveOrder('tenant-a', fresh, order());
    if (accepted.kind !== 'created') throw new Error('unreachable');
    expect(await facade.receiveCancel('tenant-a', 'delegation:del_e2')).toMatchObject({
      outcome: 'canceling',
      receipt: { state: 'canceling', runId: accepted.receipt.runId }
    });
    expect(await facade.converge('tenant-a', 10)).toEqual([
      { orderKey: 'delegation:del_e2', outcome: 'settled' }
    ]);
    // The receipt vocabulary has no 'canceled' terminal state (noted open
    // for A01's DTO freeze): a canceled run settles 'failed' with a null
    // digest — the run's own ledger row keeps the stopped-at facts.
    expect(await facade.readReceipt('tenant-a', 'delegation:del_e2')).toMatchObject({
      state: 'failed',
      resultDigest: null
    });
  });
});
