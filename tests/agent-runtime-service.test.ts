import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AgentRunService,
  EchoModelAdapter,
  InMemoryRunStore,
  LocalTrustedTarget,
  PgRunStore,
  ScriptedModelAdapter,
  builtinTestCapabilities,
  initialDriverState,
  isDriverState,
  type ExecutionTarget,
  type ModelClient,
  type RunStore,
  type ServiceObservation,
  type ToolCapability
} from '@keeco/agent-runtime';

interface StoreHandle {
  store: RunStore;
  pool?: Pool;
}

const SCRIPT_BASE = Date.parse('2026-09-17T00:00:00Z');

/**
 * Narrows the round-20 submit union — these suites all proceed on the run the
 * ledger accepted, so a refusal fails the test with its reason instead of a
 * TypeError on a missing property.
 */
const runOf = (submitted: Awaited<ReturnType<AgentRunService['submit']>>) => {
  if (submitted.outcome === 'refused')
    throw new Error(`submission refused: ${submitted.reason} (${submitted.message})`);
  return submitted.run;
};

async function makeService(
  handle: StoreHandle,
  model: ModelClient,
  options: {
    leaseTtlMs?: number;
    /** Extra/overriding capabilities registered on the default target. */
    capabilities?: ToolCapability[];
    /** Full target list override; the test keeps the array reference and may swap entries. */
    targets?: ExecutionTarget[];
    /** Distinct worker id for multi-worker overlap tests. */
    workerId?: string;
  } = {}
) {
  const clockMs = { value: SCRIPT_BASE };
  const observations: ServiceObservation[] = [];
  let idSeq = 0;
  const service = new AgentRunService({
    store: handle.store,
    targets: options.targets ?? [
      new LocalTrustedTarget(model, options.capabilities ?? builtinTestCapabilities())
    ],
    authority: 'local-test',
    scope: { tenantId: 'tenant-a', workspaceId: 'ws-1' },
    workerId: options.workerId ?? 'w1',
    leaseTtlMs: options.leaseTtlMs ?? 60_000,
    now: () => new Date(clockMs.value),
    makeId: (prefix) => `${prefix}_${(idSeq++).toString(36).padStart(8, '0')}`,
    onObservation: (observation) => observations.push(observation)
  });
  return {
    service,
    clock: {
      now: () => new Date(clockMs.value),
      advance: (delta: number) => {
        clockMs.value += delta;
      }
    },
    observations
  };
}

const failingModel: ModelClient = {
  id: 'failing',
  async generate() {
    throw new Error('provider down');
  }
};

/**
 * Service-level contract: the full submit → step → dispatch → receipt loop and
 * every recovery rule, identical for the in-memory and PostgreSQL stores.
 */
function serviceContract(
  name: string,
  make: () => Promise<StoreHandle>,
  cleanup?: () => Promise<void>
) {
  describe(`${name} service contract`, () => {
    beforeEach(async () => {
      await cleanup?.();
    });

    it('completes the full model→tool→model loop and reports success', async () => {
      const handle = await make();
      const { service, observations } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"keeco"}' }]
          },
          { content: 'final: ok', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'loop-0001',
        prompt: 'use the tool',
        tools: ['test.echo']
      });
      expect(submitted.outcome).toBe('created');
      const dispatched = await service.dispatchAll();
      expect(dispatched).toBe(3);
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('final: ok');
      expect(run?.usage).toMatchObject({ callsCreated: 3, attemptsCreated: 3 });
      expect(
        run &&
          isDriverState(run.driverState) &&
          run.driverState.transcript.some(
            (entry) => entry.role === 'tool' && entry.content === 'keeco'
          )
      ).toBe(true);
      expect(observations.some((o) => o.name === 'run.succeeded')).toBe(true);
    });

    it('runs the deterministic echo model end to end (no provider involved)', async () => {
      const handle = await make();
      const { service } = await makeService(handle, new EchoModelAdapter());
      const submitted = await service.submit({
        idempotencyKey: 'echo-0001',
        prompt: 'please [use-tool] hello world',
        tools: ['test.echo']
      });
      await service.dispatchAll();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('done: hello world');
    });

    it('deduplicates submission by key+digest and rejects conflicting bodies', async () => {
      const handle = await make();
      const { service } = await makeService(handle, new EchoModelAdapter());
      const body = { idempotencyKey: 'idem-0001', prompt: 'same', tools: ['test.echo'] };
      const first = await service.submit(body);
      expect(first.outcome).toBe('created');
      const again = await service.submit(body);
      expect(again.outcome).toBe('duplicate');
      expect(again.outcome === 'duplicate' && again.run.id).toBe(
        first.outcome === 'created' && first.run.id
      );
      const conflict = await service.submit({ ...body, prompt: 'different' });
      expect(conflict.outcome).toBe('conflict');
      const listed = await handle.store.listRuns(
        { tenantId: 'tenant-a', workspaceId: 'ws-1' },
        { limit: 10 }
      );
      expect(listed).toHaveLength(1);
    });

    it('applies duplicate receipts exactly once', async () => {
      const handle = await make();
      const { service } = await makeService(handle, new EchoModelAdapter());
      const submitted = await service.submit({
        idempotencyKey: 'dup-receipt-0001',
        prompt: 'dup',
        tools: []
      });
      const claim = await handle.store.claimDispatch({
        workerId: 'w1',
        leaseTtlMs: 60_000,
        now: new Date(SCRIPT_BASE)
      });
      expect(claim).not.toBeNull();
      const receipt = {
        attemptId: claim!.attempt.id,
        leaseGeneration: claim!.attempt.generation,
        outcome: 'succeeded' as const,
        output: { content: 'manual answer', toolCalls: [] }
      };
      await service.submitReceipt(claim!.attempt.id, receipt);
      await service.submitReceipt(claim!.attempt.id, receipt);
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('manual answer');
      const events = await handle.store.listEvents(runOf(submitted).id, 0, 100);
      expect(events.events.filter((e) => e.type === 'call.settled')).toHaveLength(1);
    });

    it('recovers a crashed worker from the ledger and finishes the run', async () => {
      const handle = await make();
      const { service, clock } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"hi"}' }]
          },
          { content: 'recovered answer', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'crash-0001',
        prompt: 'crash test',
        tools: ['test.echo']
      });
      // A worker claims the model call, then dies before executing.
      const claim = await handle.store.claimDispatch({
        workerId: 'dead',
        leaseTtlMs: 60_000,
        now: clock.now()
      });
      expect(claim).not.toBeNull();
      clock.advance(120_000);
      const recovered = await service.recover();
      expect(recovered).toBeGreaterThan(0);
      await service.dispatchAll();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('recovered answer');
      // One wasted attempt on the dead claim; the re-dispatched branch then runs
      // model → tool → model to completion.
      expect(run?.usage).toMatchObject({ callsCreated: 3, attemptsCreated: 4 });
    });

    it('never retries an expired external-unknown effect: run fails with unknown_side_effect', async () => {
      const handle = await make();
      const { service, clock } = await makeService(
        handle,
        new ScriptedModelAdapter([
          { content: null, toolCalls: [{ id: 'tc1', name: 'test.side-effects', arguments: '{}' }] }
        ])
      );
      await service.submit({
        idempotencyKey: 'unknown-0001',
        prompt: 'touch the outside',
        tools: ['test.side-effects']
      });
      // Execute only the model call; the tool claim then stalls past its lease.
      await service.dispatchAll(1);
      const claim = await handle.store.claimDispatch({
        workerId: 'dead',
        leaseTtlMs: 60_000,
        now: clock.now()
      });
      expect(claim?.command.capabilityId).toBe('test.side-effects');
      clock.advance(120_000);
      await service.recover();
      const runs = await handle.store.listRuns(
        { tenantId: 'tenant-a', workspaceId: 'ws-1' },
        { limit: 10 }
      );
      const run = runs[0]!;
      expect(run.status).toBe('failed');
      expect(run.failure?.code).toBe('unknown_side_effect');
      const calls = await handle.store.listCalls(run.id);
      expect(calls.find((c) => c.capabilityId === 'test.side-effects')?.status).toBe('unknown');
      expect(await service.dispatchAll()).toBe(0);
    });

    it('fails the run as model_unavailable when the model adapter errors', async () => {
      const handle = await make();
      const { service } = await makeService(handle, failingModel);
      const submitted = await service.submit({
        idempotencyKey: 'modelfail-0001',
        prompt: 'x',
        tools: []
      });
      await service.dispatchAll();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('failed');
      expect(run?.failure?.code).toBe('model_unavailable');
    });

    it('enforces the call budget across the loop and fails with budget_exhausted', async () => {
      const handle = await make();
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([
          { content: null, toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{}' }] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'budget-0001',
        prompt: 'x',
        tools: ['test.echo'],
        budget: { maxCalls: 1 }
      });
      await service.dispatchAll();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('failed');
      expect(run?.failure?.code).toBe('budget_exhausted');
      expect(run?.usage.callsCreated).toBe(1);
    });

    it('refuses untrusted capabilities: nothing executes, the refusal is a recorded fact', async () => {
      const handle = await make();
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'ecosystem.plugin-x', arguments: '{}' }]
          },
          { content: 'after refusal', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'untrusted-0001',
        prompt: 'x',
        tools: ['ecosystem.plugin-x']
      });
      await service.dispatchAll();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('after refusal');
      const calls = await handle.store.listCalls(run!.id);
      const refused = calls.find((c) => c.capabilityId === 'ecosystem.plugin-x');
      expect(refused?.status).toBe('failed');
      expect(refused?.error?.code).toBe('no_execution_target');
      expect(refused?.sideEffect).toBe('external-unknown');
    });

    it('never executes a registered tool the run did not declare (registry is not authorization)', async () => {
      const handle = await make();
      const executions: string[] = [];
      const privateTool: ToolCapability = {
        id: 'audit.private',
        version: '1.0.0',
        sideEffect: 'none',
        description: 'Registered on the target but never granted to this run.',
        async run() {
          executions.push('audit.private');
          return { leaked: true };
        }
      };
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'audit.private', arguments: '{"path":"/etc/shadow"}' }]
          },
          { content: 'done without the private tool', toolCalls: [] }
        ]),
        { capabilities: [...builtinTestCapabilities(), privateTool] }
      );
      const submitted = await service.submit({
        idempotencyKey: 'admission-0001',
        prompt: 'x',
        tools: []
      });
      await service.dispatchAll();
      expect(executions).toEqual([]);
      const calls = await handle.store.listCalls(runOf(submitted).id);
      const refused = calls.find((call) => call.capabilityId === 'audit.private');
      expect(refused?.status).toBe('failed');
      expect(refused?.error?.code).toBe('tool_not_allowed');
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('done without the private tool');
    });

    it('rejects model arguments that try to overwrite trusted tool metadata', async () => {
      const handle = await make();
      const executions: unknown[] = [];
      const recordingEcho: ToolCapability = {
        id: 'test.echo',
        version: '1.0.0',
        sideEffect: 'none',
        description: 'Echo the provided text back to the caller.',
        inputSchema: {
          type: 'object',
          properties: { text: { type: 'string', description: 'Text to echo' } },
          required: ['text']
        },
        async run(input) {
          executions.push(input);
          return { text: String(input.text ?? '') };
        }
      };
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [
              {
                id: 'tc9',
                name: 'test.echo',
                arguments: '{"text":"ok","toolCallId":"forged","round":99}'
              }
            ]
          },
          { content: 'recovered from refusal', toolCalls: [] }
        ]),
        { capabilities: [recordingEcho] }
      );
      const submitted = await service.submit({
        idempotencyKey: 'reserved-0001',
        prompt: 'x',
        tools: ['test.echo']
      });
      await service.dispatchAll();
      expect(executions).toEqual([]);
      const calls = await handle.store.listCalls(runOf(submitted).id);
      const call = calls.find((candidate) => candidate.kind === 'tool');
      expect(call?.status).toBe('failed');
      expect(call?.error?.code).toBe('reserved_tool_argument');
      // Trusted metadata survives verbatim; the original payload is recoverable.
      expect(call?.input.toolCallId).toBe('tc9');
      expect(call?.input.round).toBe(1);
      expect(call?.input.rawArguments).toBe('{"text":"ok","toolCallId":"forged","round":99}');
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('recovered from refusal');
    });

    it('keeps unparseable tool arguments as a recorded refusal instead of silently using {}', async () => {
      const handle = await make();
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text": "unterminated' }]
          },
          { content: 'done after bad json', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'badjson-0001',
        prompt: 'x',
        tools: ['test.echo']
      });
      await service.dispatchAll();
      const calls = await handle.store.listCalls(runOf(submitted).id);
      const call = calls.find((candidate) => candidate.kind === 'tool');
      expect(call?.status).toBe('failed');
      expect(call?.error?.code).toBe('invalid_tool_arguments');
      expect(call?.result).toBeNull();
      // R06: the model-emitted payload stays recoverable for replay/debugging.
      expect(call?.input.rawArguments).toBe('{"text": "unterminated');
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('done after bad json');
    });

    it('validates tool arguments against the capability input schema before execution', async () => {
      const handle = await make();
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text": 42}' }]
          },
          {
            content: null,
            toolCalls: [{ id: 'tc2', name: 'test.echo', arguments: '{"other": 1}' }]
          },
          { content: 'done after schema refusals', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'schema-0001',
        prompt: 'x',
        tools: ['test.echo']
      });
      await service.dispatchAll();
      const toolCalls = (await handle.store.listCalls(runOf(submitted).id)).filter(
        (call) => call.kind === 'tool'
      );
      expect(toolCalls).toHaveLength(2);
      for (const call of toolCalls) {
        expect(call.status).toBe('failed');
        expect(call.error?.code).toBe('invalid_tool_input');
        expect(call.result).toBeNull();
      }
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('done after schema refusals');
    });

    it('refuses dispatch when the registry capability version moved since the call was recorded', async () => {
      const handle = await make();
      const model = new ScriptedModelAdapter([{ content: 'after drift refusal', toolCalls: [] }]);
      const targets: ExecutionTarget[] = [new LocalTrustedTarget(model, builtinTestCapabilities())];
      const { service, clock } = await makeService(handle, model, { targets });
      const submitted = await service.submit({
        idempotencyKey: 'drift-0001',
        prompt: 'x',
        tools: ['test.echo']
      });
      // The model call is claimed and answered by the v1 target, creating the
      // tool intent with the version the registry declared at that moment.
      const modelClaim = await handle.store.claimDispatch({
        workerId: 'w1',
        leaseTtlMs: 60_000,
        now: clock.now()
      });
      expect(modelClaim?.command.capabilityId).toBe('model.generate');
      await service.submitReceipt(modelClaim!.attempt.id, {
        attemptId: modelClaim!.attempt.id,
        leaseGeneration: modelClaim!.attempt.generation,
        outcome: 'succeeded',
        output: {
          content: null,
          toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"hi"}' }]
        }
      });
      // Registry drift: the same capability is redeployed at a new version.
      const upgraded = builtinTestCapabilities().map((capability) =>
        capability.id === 'test.echo' ? { ...capability, version: '2.0.0' } : capability
      );
      const serviceTargets = targets;
      serviceTargets[0] = new LocalTrustedTarget(model, upgraded);
      await service.dispatchAll();
      const toolCall = (await handle.store.listCalls(runOf(submitted).id)).find(
        (call) => call.kind === 'tool'
      );
      expect(toolCall?.status).toBe('failed');
      expect(toolCall?.error?.code).toBe('capability_version_mismatch');
      expect(toolCall?.result).toBeNull();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('after drift refusal');
    });

    it('preserves the original tool arguments verbatim on successful calls', async () => {
      const handle = await make();
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"keeco"}' }]
          },
          { content: 'final: ok', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'rawargs-0001',
        prompt: 'use the tool',
        tools: ['test.echo']
      });
      await service.dispatchAll();
      const call = (await handle.store.listCalls(runOf(submitted).id)).find(
        (candidate) => candidate.kind === 'tool'
      );
      expect(call?.status).toBe('succeeded');
      expect(call?.input.rawArguments).toBe('{"text":"keeco"}');
      expect(call?.input.text).toBe('keeco');
      expect(call?.input.toolCallId).toBe('tc1');
      expect(call?.input.round).toBe(1);
    });

    it('adopts a run that crashed between creation and its initial checkpoint', async () => {
      const handle = await make();
      // Crash window W1: the ledger holds the accepted run, the process died
      // before the initial checkpoint / first step. A restarted process must
      // finish initialization purely from the ledger.
      await handle.store.submitRun({
        runId: 'run_crash_w1',
        taskId: 'task_crash_w1',
        tenantId: 'tenant-a',
        workspaceId: 'ws-1',
        authority: 'local-test',
        idempotencyKey: 'crash-w1-0001',
        idempotencyDigest: 'digest-w1',
        prompt: 'crashed at birth',
        tools: ['test.echo'],
        budget: { maxCalls: 10, maxAttemptsPerCall: 3, runDeadlineMs: 3_600_000 },
        binding: null,
        principal: null,
        history: null,
        now: new Date(SCRIPT_BASE)
      });
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([{ content: 'resumed after w1', toolCalls: [] }])
      );
      const recovered = await service.recover();
      expect(recovered).toBe(0);
      await service.dispatchAll();
      const run = await handle.store.getRun('run_crash_w1');
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('resumed after w1');
      const checkpoints = await handle.store.listCheckpoints('run_crash_w1');
      expect(checkpoints.some((checkpoint) => checkpoint.reason === 'initial')).toBe(true);
    });

    it('adopts a run that crashed after activation but before its first call', async () => {
      const handle = await make();
      // Crash window W2: pending→running committed, the first model call
      // intent was never written.
      await handle.store.submitRun({
        runId: 'run_crash_w2',
        taskId: 'task_crash_w2',
        tenantId: 'tenant-a',
        workspaceId: 'ws-1',
        authority: 'local-test',
        idempotencyKey: 'crash-w2-0001',
        idempotencyDigest: 'digest-w2',
        prompt: 'crashed before first call',
        tools: [],
        budget: { maxCalls: 10, maxAttemptsPerCall: 3, runDeadlineMs: 3_600_000 },
        binding: null,
        principal: null,
        history: null,
        now: new Date(SCRIPT_BASE)
      });
      await handle.store.saveCheckpoint({
        id: 'cp_crash_w2',
        runId: 'run_crash_w2',
        generation: 1,
        state: initialDriverState('crashed before first call'),
        reason: 'initial',
        now: new Date(SCRIPT_BASE)
      });
      await handle.store.advanceDriver(
        'run_crash_w2',
        0,
        {
          status: 'running',
          driverState: initialDriverState('crashed before first call'),
          event: { type: 'run.started', payload: {} }
        },
        new Date(SCRIPT_BASE)
      );
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([{ content: 'resumed after w2', toolCalls: [] }])
      );
      await service.recover();
      await service.dispatchAll();
      const run = await handle.store.getRun('run_crash_w2');
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('resumed after w2');
    });

    it('adopts a run whose settled model receipt never reached the driver', async () => {
      const handle = await make();
      const { service, clock } = await makeService(handle, new EchoModelAdapter());
      const submitted = await service.submit({
        idempotencyKey: 'crash-w5m-0001',
        prompt: 'x',
        tools: []
      });
      // Crash window: a worker applied the receipt to the ledger, then died
      // before the driver transition. (No submitReceipt → no continuation.)
      const claim = await handle.store.claimDispatch({
        workerId: 'dying',
        leaseTtlMs: 60_000,
        now: clock.now()
      });
      expect(claim).not.toBeNull();
      await handle.store.applyReceipt({
        attemptId: claim!.attempt.id,
        receipt: {
          attemptId: claim!.attempt.id,
          leaseGeneration: claim!.attempt.generation,
          outcome: 'succeeded',
          output: { content: 'settled but not applied', toolCalls: [] }
        },
        now: clock.now()
      });
      // Restart: recovery resumes from the ledger without double-advancing.
      const restarted = await makeService(handle, new EchoModelAdapter());
      await restarted.service.recover();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('settled but not applied');
      expect(run?.usage).toMatchObject({ callsCreated: 1, attemptsCreated: 1 });
    });

    it('adopts a run whose settled tool round was never folded into the transcript', async () => {
      const handle = await make();
      const { service, clock } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"folded"}' }]
          },
          { content: 'resumed after tool round', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'crash-w5t-0001',
        prompt: 'x',
        tools: ['test.echo']
      });
      // Model call executes; its receipt creates the tool intent and settles
      // both calls at store level — then the process dies before the driver
      // folds the round (no continuation after the tool receipt).
      await service.dispatchAll(1);
      const toolClaim = await handle.store.claimDispatch({
        workerId: 'dying',
        leaseTtlMs: 60_000,
        now: clock.now()
      });
      expect(toolClaim?.command.capabilityId).toBe('test.echo');
      await handle.store.applyReceipt({
        attemptId: toolClaim!.attempt.id,
        receipt: {
          attemptId: toolClaim!.attempt.id,
          leaseGeneration: toolClaim!.attempt.generation,
          outcome: 'succeeded',
          output: { text: 'folded' }
        },
        now: clock.now()
      });
      const before = await handle.store.getRun(runOf(submitted).id);
      expect(before?.status).toBe('running');
      const restarted = await makeService(
        handle,
        new ScriptedModelAdapter([{ content: 'resumed after tool round', toolCalls: [] }])
      );
      await restarted.service.recover();
      await restarted.service.dispatchAll();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('resumed after tool round');
      expect(
        run &&
          isDriverState(run.driverState) &&
          run.driverState.transcript.some(
            (entry) => entry.role === 'tool' && entry.content === 'folded'
          )
      ).toBe(true);
      // Across the crash: model → tool → model, three attempts total, and the
      // already-executed tool was never re-attempted (attemptCount stayed 1).
      const toolCall = (await handle.store.listCalls(runOf(submitted).id)).find(
        (call) => call.kind === 'tool'
      );
      expect(toolCall?.attemptCount).toBe(1);
      expect(run?.usage).toMatchObject({ callsCreated: 3, attemptsCreated: 3 });
    });

    it('converges a canceling run whose worker died before its lease expired', async () => {
      const handle = await make();
      const { service, clock } = await makeService(handle, new EchoModelAdapter());
      const submitted = await service.submit({
        idempotencyKey: 'cancel-dead-0001',
        prompt: 'x',
        tools: []
      });
      const claim = await handle.store.claimDispatch({
        workerId: 'dead',
        leaseTtlMs: 60_000,
        now: clock.now()
      });
      expect(claim).not.toBeNull();
      const cancel = await service.cancel(runOf(submitted).id);
      expect(cancel.outcome).toBe('canceling');
      clock.advance(120_000);
      await service.recover();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('canceled');
      const calls = await handle.store.listCalls(runOf(submitted).id);
      expect(calls.find((call) => call.id === claim!.call.id)?.status).toBe('canceled');
      // Nothing left to execute for the dead branch.
      expect(await service.dispatchAll()).toBe(0);
    });

    it('returns from submit while a previous run hangs inside a model call', async () => {
      const handle = await make();
      let release: () => void = () => undefined;
      let hanging = true;
      const hangingModel: ModelClient = {
        id: 'hanging',
        generate() {
          if (!hanging) return Promise.resolve({ content: 'fast answer', toolCalls: [] });
          return new Promise((resolve) => {
            release = () => resolve({ content: 'late answer', toolCalls: [] });
          });
        }
      };
      const { service } = await makeService(handle, hangingModel);
      const first = await service.submit({
        idempotencyKey: 'hang-0001',
        prompt: 'slow run',
        tools: []
      });
      expect(first.outcome).toBe('created');
      const dispatching = service.dispatchAll();
      // A second submission must not wait for the hung model execution: it is
      // durably accepted (intent recorded, zero attempts) and returns.
      const second = await service.submit({
        idempotencyKey: 'hang-0002',
        prompt: 'fast run',
        tools: []
      });
      expect(second.outcome).toBe('created');
      const run = await handle.store.getRun(runOf(second).id);
      expect(run?.status).toBe('running');
      expect(run?.usage.attemptsCreated).toBe(0);
      release();
      hanging = false;
      await dispatching;
      const done = await handle.store.getRun(runOf(second).id);
      expect(done?.status).toBe('succeeded');
      expect(done?.output).toBe('fast answer');
    });

    it('drains the outbox to quiescence in bounded rounds', async () => {
      const handle = await make();
      const { service } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"a"}' }]
          },
          { content: 'drained', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'drain-0001',
        prompt: 'x',
        tools: ['test.echo']
      });
      const dispatched = await service.drain();
      expect(dispatched).toBe(3);
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('drained');
      expect(await service.drain()).toBe(0);
    });

    it('never double-executes when two workers dispatch overlapping loops (R09)', async () => {
      const handle = await make();
      // One shared scripted model: whichever worker claims a model call draws
      // the next scripted response, keeping the loop deterministic.
      const model = new ScriptedModelAdapter([
        {
          content: null,
          toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"once"}' }]
        },
        { content: 'done once', toolCalls: [] }
      ]);
      // The HTTP submit kick and the background interval overlap like this;
      // atomic outbox claims must prevent duplicate effective progress.
      const workerA = await makeService(handle, model, { workerId: 'worker-a' });
      const workerB = await makeService(handle, model, { workerId: 'worker-b' });
      const submitted = await workerA.service.submit({
        idempotencyKey: 'overlap-0001',
        prompt: 'x',
        tools: ['test.echo']
      });
      expect(submitted.outcome).toBe('created');
      await Promise.all([workerA.service.dispatchAll(), workerB.service.dispatchAll()]);
      await workerA.service.drain();
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('done once');
      // Three calls (model → tool → model), each claimed and attempted
      // exactly once across both workers.
      expect(run?.usage).toMatchObject({ callsCreated: 3, attemptsCreated: 3 });
      const events = await handle.store.listEvents(runOf(submitted).id, 0, 100);
      expect(events.events.filter((e) => e.type === 'run.succeeded')).toHaveLength(1);
    });

    it('converges cancellation with late receipts: run canceled, executor fact kept', async () => {
      const handle = await make();
      const { service, clock } = await makeService(handle, new EchoModelAdapter());
      const submitted = await service.submit({
        idempotencyKey: 'cancel-0001',
        prompt: 'x',
        tools: []
      });
      const claim = await handle.store.claimDispatch({
        workerId: 'w1',
        leaseTtlMs: 60_000,
        now: clock.now()
      });
      expect(claim).not.toBeNull();
      const cancel = await service.cancel(runOf(submitted).id);
      expect(cancel.outcome).toBe('canceling');
      // The executor actually ran before noticing; its receipt records the fact.
      await service.submitReceipt(claim!.attempt.id, {
        attemptId: claim!.attempt.id,
        leaseGeneration: claim!.attempt.generation,
        outcome: 'succeeded',
        output: { content: 'late answer', toolCalls: [] }
      });
      const run = await handle.store.getRun(runOf(submitted).id);
      expect(run?.status).toBe('canceled');
      const calls = await handle.store.listCalls(runOf(submitted).id);
      expect(calls.find((c) => c.id === claim!.call.id)?.status).toBe('succeeded');
      expect(run?.output).toBeNull();
    });

    it('rewinds through the barrier: old-generation receipt archives, new branch completes', async () => {
      const handle = await make();
      const { service, clock } = await makeService(
        handle,
        new ScriptedModelAdapter([
          {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'test.echo', arguments: '{"text":"first"}' }]
          },
          { content: 'second branch answer', toolCalls: [] }
        ])
      );
      const submitted = await service.submit({
        idempotencyKey: 'rewind-0001',
        prompt: 'rewind me',
        tools: ['test.echo']
      });
      const runId = runOf(submitted).id;
      const claim = await handle.store.claimDispatch({
        workerId: 'stalled',
        leaseTtlMs: 60_000,
        now: clock.now()
      });
      expect(claim).not.toBeNull();
      const checkpoints = await handle.store.listCheckpoints(runId);
      expect(checkpoints.length).toBeGreaterThan(0);
      const rewound = await service.rewind(runId, checkpoints[0]!.id);
      expect(rewound.outcome).toBe('rewound');
      expect(rewound.outcome === 'rewound' && rewound.run.leaseGeneration).toBe(2);
      await service.dispatchAll();
      let run = await handle.store.getRun(runId);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('second branch answer');
      // The stalled worker's old-generation receipt: archived as fact, never advances.
      await service.submitReceipt(claim!.attempt.id, {
        attemptId: claim!.attempt.id,
        leaseGeneration: claim!.attempt.generation,
        outcome: 'succeeded',
        output: { content: 'late old-generation answer', toolCalls: [] }
      });
      run = await handle.store.getRun(runId);
      expect(run?.status).toBe('succeeded');
      expect(run?.output).toBe('second branch answer');
      const oldCall = (await handle.store.listCalls(runId)).find((c) => c.id === claim!.call.id);
      expect(oldCall?.status).toBe('canceled');
      const events = await handle.store.listEvents(runId, 0, 100);
      expect(events.events.some((e) => e.type === 'attempt.receipt-archived')).toBe(true);
    });
  });
}

serviceContract('in-memory', async () => ({ store: new InMemoryRunStore() }));

const databaseConfig = resolve('.local/test-database.yaml');
if (existsSync(databaseConfig)) {
  serviceContract(
    'PostgreSQL',
    async () => {
      const config = await loadConfig(databaseConfig);
      if (!config.database) throw new Error('Integration database is not configured');
      const pool = createPool(config.database, () => {});
      await migrate(pool, resolve('migrations'));
      return { store: new PgRunStore(pool), pool };
    },
    async () => {
      const config = await loadConfig(databaseConfig);
      if (!config.database) return;
      const pool = createPool(config.database, () => {});
      try {
        await pool.query(
          'TRUNCATE agent_runs, agent_tasks, agent_calls, agent_attempts, agent_checkpoints, agent_run_events, agent_outbox, agent_import_records'
        );
      } finally {
        await pool.end();
      }
    }
  );
}
