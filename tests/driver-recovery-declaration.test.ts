import { describe, expect, it } from 'vitest';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  defaultAgentDriver,
  nextDriverAction,
  type AgentDriver
} from '@keeco/agent-runtime';

const scope = { tenantId: 'local', workspaceId: 'default' };

/** H-1 fixture: an executor whose checkpoints are process-lifetime-scoped. */
const restartOnlyDriver: AgentDriver = {
  ...defaultAgentDriver,
  id: 'test.restart-only',
  version: '1',
  recovery: 'restart-only'
};

describe('H-1 driver recovery capability declaration', () => {
  it('pins the restart-only contract with every checkpoint and keeps the default byte-compatible', async () => {
    const store = new InMemoryRunStore();
    const restartOnly = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [],
      driver: restartOnlyDriver
    });
    const submitted = await restartOnly.submit({ idempotencyKey: 'restart-pin', prompt: 'hello' });
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    const run = await store.getRun(submitted.run.id);
    expect(run?.driverState).toMatchObject({
      strategy: { id: 'test.restart-only', version: '1', recovery: 'restart-only' }
    });

    const ordinary = new AgentRunService({ store, scope, authority: 'test', targets: [] });
    const ordinarySubmitted = await ordinary.submit({
      idempotencyKey: 'default-pin',
      prompt: 'hello'
    });
    if (ordinarySubmitted.outcome !== 'created') throw new Error('submission failed');
    const ordinaryRun = await store.getRun(ordinarySubmitted.run.id);
    expect((ordinaryRun?.driverState as { strategy?: object }).strategy).toEqual({
      id: 'keeco.agent-loop',
      version: '1'
    });
  });

  it('ends a restart-only run explicitly when its lease is provably lost, never re-dispatching the checkpoint', async () => {
    const store = new InMemoryRunStore();
    let clockMs = 0;
    const now = () => new Date(clockMs);
    const service = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [],
      driver: restartOnlyDriver,
      leaseTtlMs: 60_000,
      now
    });
    const submitted = await service.submit({ idempotencyKey: 'restart-expired', prompt: 'hello' });
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    // The holder claimed the model call and died before executing it.
    const claim = await store.claimDispatch({ workerId: 'dead', leaseTtlMs: 60_000, now: now() });
    if (!claim) throw new Error('claim failed');
    clockMs = 120_000;
    await service.recover();
    const run = await store.getRun(submitted.run.id);
    expect(run?.status).toBe('failed');
    expect(run?.failure?.code).toBe('recovery_unavailable');
    expect(run?.failure?.message).toContain('restart-only');
    // The expired checkpoint is not an admissible resumption point: the
    // re-queued intent can never be claimed for a terminal run.
    expect(
      await store.claimDispatch({ workerId: 'next', leaseTtlMs: 60_000, now: now() })
    ).toBeNull();
  });

  it('still resumes the default checkpoint-compatible driver after lease expiry', async () => {
    const store = new InMemoryRunStore();
    let clockMs = 0;
    const now = () => new Date(clockMs);
    const target = new LocalTrustedTarget(
      {
        id: 'echo',
        async generate() {
          return { content: 'recovered ok', toolCalls: [] };
        }
      },
      []
    );
    const service = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [target],
      leaseTtlMs: 60_000,
      now
    });
    const submitted = await service.submit({
      idempotencyKey: 'compatible-expired',
      prompt: 'hello'
    });
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    const claim = await store.claimDispatch({ workerId: 'dead', leaseTtlMs: 60_000, now: now() });
    if (!claim) throw new Error('claim failed');
    clockMs = 120_000;
    await service.recover();
    await service.dispatchAll();
    const run = await store.getRun(submitted.run.id);
    expect(run?.status).toBe('succeeded');
    expect(run?.output).toBe('recovered ok');
  });

  it('never nudges a restart-only run from the recovery adoption scan', async () => {
    const store = new InMemoryRunStore();
    let decisions = 0;
    const counting: AgentDriver = {
      ...restartOnlyDriver,
      next: (state) => {
        decisions += 1;
        return nextDriverAction(state);
      }
    };
    const service = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [],
      driver: counting
    });
    const submitted = await service.submit({ idempotencyKey: 'restart-nudge', prompt: 'hello' });
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    const afterSubmit = decisions;
    expect(afterSubmit).toBeGreaterThan(0);
    await service.recover();
    expect(decisions).toBe(afterSubmit);
    expect((await store.getRun(submitted.run.id))?.status).toBe('running');
  });

  it('still initializes a pending restart-only submission — fresh work is not checkpoint resumption', async () => {
    const store = new InMemoryRunStore();
    const pending = await store.submitRun({
      runId: 'restart-pending-run',
      taskId: 'restart-pending-task',
      ...scope,
      authority: 'test',
      idempotencyKey: 'restart-pending',
      idempotencyDigest: 'restart-pending-digest',
      prompt: 'hello',
      tools: [],
      budget: { maxCalls: 2, maxAttemptsPerCall: 1, runDeadlineMs: 60_000 },
      binding: null,
      principal: null,
      history: null,
      now: new Date()
    });
    const service = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [],
      driver: restartOnlyDriver
    });
    await service.recover();
    const run = await store.getRun(pending.run.id);
    expect(run?.status).toBe('running');
    expect(run?.driverState).toMatchObject({
      strategy: { id: 'test.restart-only', version: '1', recovery: 'restart-only' }
    });
    expect(await store.listCalls(pending.run.id)).toHaveLength(1);
  });

  // Review 2026-10-09 #2, window 1: the dead holder initialized the run and
  // created its intended model call but never claimed it. A rebuilt service
  // must converge the run, never execute the checkpoint's calls.
  it('refuses to execute a foreign restart-only checkpoint claimed by a rebuilt service', async () => {
    const store = new InMemoryRunStore();
    const original = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [],
      driver: restartOnlyDriver
    });
    const submitted = await original.submit({
      idempotencyKey: 'restart-foreign-claim',
      prompt: 'hello'
    });
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    const rebuilt = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [
        new LocalTrustedTarget(
          {
            id: 'echo',
            async generate() {
              return { content: 'must never run', toolCalls: [] };
            }
          },
          []
        )
      ],
      driver: restartOnlyDriver
    });
    await rebuilt.dispatchAll();
    const run = await store.getRun(submitted.run.id);
    expect(run?.status).toBe('failed');
    expect(run?.failure?.code).toBe('recovery_unavailable');
    const calls = await store.listCalls(submitted.run.id);
    expect(calls.some((call) => call.kind === 'model' && call.status === 'failed')).toBe(true);
  });

  // Review 2026-10-09 #2, window 2: the receipt was applied but the holder
  // died before the driver consumed it. No in-flight attempt remains, so the
  // lease scan alone would leave the run running forever — the adoption scan
  // of a foreign executor must converge it.
  it('converges a restart-only run whose settled receipt its dead holder never consumed', async () => {
    const store = new InMemoryRunStore();
    const original = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [],
      driver: restartOnlyDriver
    });
    const submitted = await original.submit({
      idempotencyKey: 'restart-orphan-receipt',
      prompt: 'hello'
    });
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    const claim = await store.claimDispatch({
      workerId: 'dead-holder',
      leaseTtlMs: 60_000,
      now: new Date()
    });
    if (!claim) throw new Error('claim failed');
    await store.applyReceipt({
      attemptId: claim.attempt.id,
      receipt: {
        attemptId: claim.attempt.id,
        leaseGeneration: claim.attempt.generation,
        outcome: 'succeeded',
        output: { content: 'settled unseen', toolCalls: [] }
      },
      now: new Date()
    });
    expect((await store.getRun(submitted.run.id))?.status).toBe('running');
    const rebuilt = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [],
      driver: restartOnlyDriver
    });
    await rebuilt.recover();
    const run = await store.getRun(submitted.run.id);
    expect(run?.status).toBe('failed');
    expect(run?.failure?.code).toBe('recovery_unavailable');
  });

  // The review's exact window-1 repro: recover() first, then dispatchAll().
  // The adoption scan converges the foreign run before any claim happens.
  it('never resumes a foreign restart-only run through recover-then-dispatch', async () => {
    const store = new InMemoryRunStore();
    const original = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [],
      driver: restartOnlyDriver
    });
    const submitted = await original.submit({
      idempotencyKey: 'restart-foreign-recover',
      prompt: 'hello'
    });
    if (submitted.outcome !== 'created') throw new Error('submission failed');
    const rebuilt = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [
        new LocalTrustedTarget(
          {
            id: 'echo',
            async generate() {
              return { content: 'must never run', toolCalls: [] };
            }
          },
          []
        )
      ],
      driver: restartOnlyDriver
    });
    await rebuilt.recover();
    await rebuilt.dispatchAll();
    const run = await store.getRun(submitted.run.id);
    expect(run?.status).toBe('failed');
    expect(run?.failure?.code).toBe('recovery_unavailable');
    expect(run?.output ?? null).toBeNull();
  });
});
