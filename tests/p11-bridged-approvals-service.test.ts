/**
 * P11 (V94 审批继续): the bridge approval SERVICE and the orchestrator's
 * terminal convergence, in-memory. WRITTEN, NOT RUN — the unified
 * verification phase (§28.10) executes these.
 *
 * Part A proves the BridgeApprovalService mapping against a scripted
 * approvals port:
 * - authority is the F03.1 hold registry — no hold or a lost hold degrades
 *   to 'unavailable' (fail-closed deny) before any durable row appears;
 * - the ask digest is sha256 over the lossless arguments JSON ('null' for a
 *   no-arguments ask), so a re-execution derives the same digest;
 * - replay maps the crash-window decision verbatim: approved →
 *   'allowed-once', rejected → 'rejected', anything else → 'cancelled';
 * - a digest-mismatched row refuses as 'unavailable';
 * - the wait races BOTH the caller's turn signal and the hold's loss signal,
 *   and expired/cancelled waits deny without attributing a human rejection.
 *
 * Part B proves through the real AgentRunOrchestrator over the fixture
 * MemoryRunLedger that pending asks converge on the DEFINITIVELY-terminal
 * paths only: settlement success and cancelBridgedRun flip them, while a
 * plain release (a graceful restart) keeps them decidable for the next
 * holder — that IS the continue semantic.
 */
import { createHash } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { SessionId } from '@keeco/harness/runtime/session';
import { ToolCallId } from '@keeco/harness/runtime/types';
import type { Agent } from '@keeco/harness/runtime/agent';
import type {
  BridgedApprovalRecordOutcome,
  BridgedToolApprovalRecord,
  RunToolApprovalPort
} from '@keeco/harness';
import type { SessionClaimInput } from '@keeco/harness';
import {
  AgentRunOrchestrator,
  BridgeApprovalService,
  HarnessBootstrap
} from '@keeco/execution-plane';
import type { RunSettlementCallback } from '@keeco/execution-plane';
import {
  FixtureSessionTable,
  GatedGovernedClient,
  MemoryRunLedger,
  MemorySessionPersistence,
  createMemoryPersistencePlugin,
  fixtureResolver,
  invocationFor,
  delay,
  until
} from './fixtures/dsh-run-path/helpers.js';

/** A hold-shaped record for the (private) LiveHold registry parameter. */
const makeHold = (runId: string, sessionId: string) => ({
  ownership: {
    tenantId: 'tenant-p11',
    conversationId: 'conv-p11',
    runId,
    runtimeSessionId: sessionId,
    publicationId: 'pub-p11',
    generationId: 'gen-p11',
    createdAt: new Date().toISOString(),
    writerFence: `fence:${runId}`
  },
  leaseMs: 30_000,
  lost: null as { reason: 'renew-refused' | 'renew-error'; at: Date } | null,
  abort: new AbortController(),
  lateWrites: [] as {
    callId: string;
    cause: string;
    at: Date;
  }[]
});

const recordOf = (status: BridgedToolApprovalRecord['status']): BridgedToolApprovalRecord => ({
  runId: 'run-p11s',
  runtimeSessionId: 'sess-p11s',
  callId: 'call-p11s',
  toolName: 'p11.tool',
  argumentsDigest: 'dg'.padEnd(64, '0'),
  argumentsJson: JSON.stringify({ seed: 'p11' }),
  status,
  writerFence: 'fence:run-p11s',
  requestedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  decidedAt: status === 'pending' ? null : new Date().toISOString(),
  decidedBy: status === 'pending' ? null : 'user-p11'
});

/** Scripted port: one programmed record outcome + one programmed wait. */
class ScriptedApprovals implements RunToolApprovalPort {
  readonly recorded: unknown[] = [];
  readonly awaitSignals: AbortSignal[] = [];
  cancels: string[] = [];
  nextRecord: BridgedApprovalRecordOutcome = { outcome: 'recorded', record: recordOf('pending') };
  nextAwait: 'approved' | 'rejected' | 'cancelled' | 'expired' | 'pending' = 'approved';

  async recordPendingApproval(input: unknown): Promise<BridgedApprovalRecordOutcome> {
    this.recorded.push(input);
    return this.nextRecord;
  }

  async awaitApproval(
    _runId: string,
    _callId: string,
    signal: AbortSignal
  ): Promise<'approved' | 'rejected' | 'cancelled' | 'expired'> {
    this.awaitSignals.push(signal);
    // 'pending' parks like the real port: the wait stays open until the
    // signal aborts (resolved 'cancelled') — without it the scripted wait
    // resolves instantly and the dual-signal race is unfalsifiable.
    if (this.nextAwait === 'pending')
      return new Promise((resolve) => {
        if (signal.aborted) return resolve('cancelled');
        signal.addEventListener('abort', () => resolve('cancelled'), { once: true });
      });
    return this.nextAwait;
  }

  async decideApproval(): Promise<never> {
    throw new Error('ScriptedApprovals.decideApproval is not part of this suite');
  }

  async listApprovals(): Promise<readonly BridgedToolApprovalRecord[]> {
    return [];
  }

  async cancelPendingApprovals(runId: string): Promise<number> {
    this.cancels.push(runId);
    return 0;
  }
}

type ApprovalServiceRequest = {
  readonly agent: Agent;
  readonly toolName: string;
  readonly callId: ReturnType<typeof ToolCallId>;
  readonly reason?: string;
  readonly arguments?: unknown;
  readonly signal: AbortSignal;
};

describe('P11 BridgeApprovalService — ask mapping (in-memory)', () => {
  const port = new ScriptedApprovals();
  const hold = makeHold('run-p11s', 'sess-p11s');
  const holds = new Map([['sess-p11s', hold]]);
  const service = new BridgeApprovalService(holds, { port, timeoutMs: 5_000 });

  const ask = (overrides: Partial<ApprovalServiceRequest> = {}) => ({
    agent: { id: SessionId('sess-p11s') } as unknown as Agent,
    toolName: 'p11.tool',
    callId: ToolCallId('call-p11s'),
    reason: 'p11 fixture ask',
    arguments: { path: '/tmp/p11', force: true },
    signal: new AbortController().signal,
    ...overrides
  });

  it('degrades fail-closed without a live hold — no durable row is ever recorded', async () => {
    const foreign = ask({ agent: { id: SessionId('sess-none') } as unknown as Agent });
    expect(await service.request(foreign)).toBe('unavailable');
    hold.lost = { reason: 'renew-refused', at: new Date() };
    expect(await service.request(ask())).toBe('unavailable');
    hold.lost = null;
    expect(port.recorded).toHaveLength(0);
  });

  it('derives the digest over the lossless arguments JSON and records under the claim-time fence', async () => {
    await service.request(ask());
    expect(port.recorded).toHaveLength(1);
    const input = port.recorded[0] as {
      argumentsDigest: string;
      argumentsJson: string;
      writerFence: string;
      runId: string;
      expiresAt: Date;
    };
    const expected = createHash('sha256')
      .update(JSON.stringify({ path: '/tmp/p11', force: true }))
      .digest('hex');
    expect(input.argumentsDigest).toBe(expected);
    expect(input.argumentsJson).toBe(JSON.stringify({ path: '/tmp/p11', force: true }));
    expect(input.writerFence).toBe('fence:run-p11s');
    expect(input.runId).toBe('run-p11s');
    // The durable deadline is the configured per-ask timeout.
    expect(input.expiresAt.getTime()).toBeGreaterThan(Date.now() + 4_000);

    const _bare = await service.request(ask({ arguments: undefined }));
    const bareInput = port.recorded[1] as { argumentsDigest: string; argumentsJson: string | null };
    expect(bareInput.argumentsJson).toBeNull();
    expect(bareInput.argumentsDigest).toBe(createHash('sha256').update('null').digest('hex'));
  });

  it('replays the crash-window decision verbatim; a digest mismatch refuses as unavailable', async () => {
    port.nextRecord = { outcome: 'replay', record: recordOf('approved') };
    expect(await service.request(ask())).toBe('allowed-once');
    port.nextRecord = { outcome: 'replay', record: recordOf('rejected') };
    expect(await service.request(ask())).toBe('rejected');
    port.nextRecord = { outcome: 'replay', record: recordOf('cancelled') };
    expect(await service.request(ask())).toBe('cancelled');
    port.nextRecord = { outcome: 'refused', reason: 'digest-mismatch' };
    expect(await service.request(ask())).toBe('unavailable');
  });

  it('maps wait outcomes without inventing a human rejection — expired denies as cancelled', async () => {
    port.nextRecord = { outcome: 'recorded', record: recordOf('pending') };
    port.nextAwait = 'approved';
    expect(await service.request(ask())).toBe('allowed-once');
    port.nextAwait = 'rejected';
    expect(await service.request(ask())).toBe('rejected');
    port.nextAwait = 'cancelled';
    expect(await service.request(ask())).toBe('cancelled');
    port.nextAwait = 'expired';
    expect(await service.request(ask())).toBe('cancelled');
  });

  it('races the wait against BOTH the caller signal and the hold-loss signal', async () => {
    port.nextRecord = { outcome: 'recorded', record: recordOf('pending') };
    // The scripted port parks (nextAwait 'pending'), so both listeners stay
    // attached while the wait is open: firing the hold's abort must abort
    // the forwarded waiter signal and settle the ask cancelled.
    port.nextAwait = 'pending';
    const signalsBefore = port.awaitSignals.length;
    const held = service.request(ask());
    // request() awaits recordPendingApproval before it forwards the waiter
    // signal — wait for THIS ask's registration, never the last test's.
    await until(() => port.awaitSignals.length > signalsBefore);
    const waiter = port.awaitSignals[port.awaitSignals.length - 1]!;
    expect(waiter.aborted).toBe(false);
    hold.abort.abort();
    expect(waiter.aborted).toBe(true);
    await expect(held).resolves.toBe('cancelled');
    // The caller's own turn signal races the same wait: a fresh ask under a
    // controller the test holds, aborted from the caller side.
    hold.abort = new AbortController();
    const caller = new AbortController();
    const steered = service.request(ask({ signal: caller.signal }));
    await until(() => port.awaitSignals.length > signalsBefore + 1);
    const callerWaiter = port.awaitSignals[port.awaitSignals.length - 1]!;
    expect(callerWaiter.aborted).toBe(false);
    caller.abort();
    expect(callerWaiter.aborted).toBe(true);
    await expect(steered).resolves.toBe('cancelled');
  });
});

describe('P11 orchestrator — pending approvals converge on terminal paths only', () => {
  const table = new FixtureSessionTable();
  const ledger = new MemoryRunLedger({ table });
  const client = new GatedGovernedClient(ledger.events);
  const approvals = new ScriptedApprovals();
  const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'p11-owner' });
  const orchestrator = new AgentRunOrchestrator({
    bootstrap,
    ledger,
    approvals: { port: approvals, timeoutMs: 5_000 }
  });
  const backends: MemorySessionPersistence[] = [];

  const ownershipFor = (suffix: string): SessionClaimInput => ({
    tenantId: 'tenant-p11o',
    conversationId: 'conv-p11o',
    runId: `run-p11o${suffix}`,
    runtimeSessionId: `sess-p11o${suffix}`,
    publicationId: 'pub-p11o',
    generationId: 'gen-p11o',
    createdAt: new Date().toISOString()
  });

  beforeAll(async () => {
    await bootstrap.mount({
      role: 'api',
      publicationId: 'pub-p11o',
      ownerId: 'p11-owner',
      entries: [{ id: 'e-p11-persist', name: 'p11-memory-persistence' }],
      moduleResolver: fixtureResolver(
        new Map([
          [
            'p11-memory-persistence',
            createMemoryPersistencePlugin('p11-memory-persistence', backends, table)
          ]
        ])
      )
    });
    bootstrap.registerGovernedRoutes({
      routes: { governed: { name: 'P11 fixture route' } },
      clientFor: () => client,
      resolveInvocation: async (input) => {
        const bound = await ledger.resolveRunForSession(input.sessionId ?? '');
        return bound ? invocationFor(bound, input.callId) : null;
      }
    });
  });

  afterAll(async () => {
    await orchestrator.dispose().then(
      () => undefined,
      () => undefined
    );
    await bootstrap.close();
  });

  it("a SUCCESSFUL settlement converges the run's pending asks before release", async () => {
    const settled: string[] = [];
    const onSettled: RunSettlementCallback = async (runId) => {
      settled.push(runId);
    };
    ledger.seedRun('run-p11oa');
    const selection = await orchestrator.selectOrCreate(
      {
        ownership: ownershipFor('a'),
        agentOptions: { provider: 'governed', model: 'p11-model' },
        resume: false
      },
      onSettled
    );
    if (selection.path !== 'bridge') throw new Error('P11: expected the bridge path');
    expect(await orchestrator.deliver('run-p11oa', 'input-a1', 'Settlement turn')).toBe(true);
    await until(() => client.inFlight);
    client.release();
    await selection.run.whenIdle();
    await until(() => settled.length === 1, 200);
    // The definitively-terminal flip happened, exactly once, for this run.
    await until(() => approvals.cancels.includes('run-p11oa'), 200);
    expect(approvals.cancels.filter((runId) => runId === 'run-p11oa')).toHaveLength(1);
    // Converge happens BEFORE release in the settlement path — the bridged
    // entry leaves in the step AFTER the cancels land, so await it.
    await until(() => !orchestrator.bridgedRunIds().includes('run-p11oa'), 200);
    expect(orchestrator.bridgedRunIds()).not.toContain('run-p11oa');
  });

  it('cancelBridgedRun converges the pending asks after the loop stops', async () => {
    ledger.seedRun('run-p11ob');
    const selection = await orchestrator.selectOrCreate({
      ownership: ownershipFor('b'),
      agentOptions: { provider: 'governed', model: 'p11-model' },
      resume: false
    });
    if (selection.path !== 'bridge') throw new Error('P11: expected the bridge path');
    expect(await orchestrator.cancelBridgedRun('run-p11ob')).toBe(true);
    expect(approvals.cancels).toContain('run-p11ob');
    expect(orchestrator.bridgedRunIds()).not.toContain('run-p11ob');
  });

  it('a PLAIN release (graceful restart) keeps the asks decidable — no terminal flip, ever', async () => {
    ledger.seedRun('run-p11oc');
    const selection = await orchestrator.selectOrCreate({
      ownership: ownershipFor('c'),
      agentOptions: { provider: 'governed', model: 'p11-model' },
      resume: false
    });
    if (selection.path !== 'bridge') throw new Error('P11: expected the bridge path');
    await orchestrator.release('run-p11oc');
    await delay(200);
    expect(approvals.cancels).not.toContain('run-p11oc');
    expect(orchestrator.bridgedRunIds()).not.toContain('run-p11oc');
  });
});
