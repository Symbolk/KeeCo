import { describe, expect, it } from 'vitest';
import {
  AgentRunService,
  buildExecutionBinding,
  InMemoryRunStore,
  LocalTrustedTarget,
  defaultAgentDriver,
  runToolsServableLocally
} from '@keeco/agent-runtime';
import type { ExecutionTarget } from '@keeco/agent-runtime';
import type { ExecutionCommand, ExecutionReceipt } from '@keeco/contracts';
import { createCapabilityGatedAdmission } from '@keeco/execution-plane';
import type { RunFacts } from '@keeco/execution-plane';
import type { SessionAdmissionStore } from '@keeco/session';

/**
 * Capability ownership (2026-10-16): browser-use resources are process-local
 * to the API, so a worker that claims a browser-sealed run fails every such
 * call with no_execution_target while the API could have served it, and a
 * worker-advanced browser session silently loses its browser tool face. These
 * tests pin both boundaries: the claim filter (runToolsServableLocally in
 * canServeRun) and the session-lane admission gate — including the
 * first-turn fix (a declared deployment face converges first turns on the
 * process that can seal it).
 */

const scope = { tenantId: 'local', workspaceId: 'default' };
const budget = { maxCalls: 4, maxAttemptsPerCall: 1, runDeadlineMs: 60_000 };

/** Minimal local-trusted target that answers one capability namespace. */
function answeringTarget(id: string, prefix: string): ExecutionTarget {
  return {
    id,
    kind: 'local-trusted',
    trusted: true,
    canExecute(capabilityId: string): boolean {
      return capabilityId === 'model.generate' || capabilityId.startsWith(prefix);
    },
    describeCapability: () => null,
    async execute(command: ExecutionCommand): Promise<ExecutionReceipt> {
      return {
        attemptId: command.attemptId,
        leaseGeneration: command.leaseGeneration,
        outcome: 'failed',
        error: { code: 'unreachable', message: 'test stub' }
      };
    }
  };
}

function requiredAdmission(options: Parameters<typeof createCapabilityGatedAdmission>[0]) {
  const gated = createCapabilityGatedAdmission(options);
  if (!gated.canExecuteSession)
    throw new Error('Admission fixture requires execution and scanning ports');
  return {
    ...gated,
    canExecuteSession: gated.canExecuteSession.bind(gated),
    scanSessionsNeedingAdvance: (
      ...args: Parameters<NonNullable<SessionAdmissionStore['scanSessionsNeedingAdvance']>>
    ) => {
      if (!gated.scanSessionsNeedingAdvance) throw new Error('Missing scan port');
      return gated.scanSessionsNeedingAdvance(...args);
    }
  };
}

describe('capability ownership: run claim filter', () => {
  it('runToolsServableLocally is exactly sealed-tools ⊆ local canExecute', () => {
    const workerTargets = [answeringTarget('worker-core', 'workflow.')];
    const sealed = (tools: string[]) =>
      ({ input: { tools } }) as Parameters<typeof runToolsServableLocally>[0];
    expect(runToolsServableLocally(sealed([]), workerTargets)).toBe(true);
    expect(runToolsServableLocally(sealed(['model.generate']), workerTargets)).toBe(true);
    expect(
      runToolsServableLocally(sealed(['model.generate', 'browser.navigate']), workerTargets)
    ).toBe(false);
    expect(
      runToolsServableLocally(sealed(['model.generate', 'browser.navigate']), [
        ...workerTargets,
        answeringTarget('api-browser', 'browser.')
      ])
    ).toBe(true);
  });

  it('a worker without browser targets leaves a browser-sealed run pending; the API advances it', async () => {
    const store = new InMemoryRunStore();
    const submitted = await store.submitRun({
      runId: 'browser-sealed-run',
      taskId: 'browser-sealed-task',
      ...scope,
      authority: 'test',
      idempotencyKey: 'browser-sealed',
      idempotencyDigest: 'browser-sealed-digest',
      prompt: 'open the page and fill the form',
      tools: ['model.generate', 'browser.navigate', 'browser.snapshot'],
      budget,
      binding: null,
      principal: null,
      history: null,
      now: new Date()
    });

    let modelCalls = 0;
    const modelTarget = new LocalTrustedTarget(
      {
        id: 'echo',
        async generate() {
          modelCalls++;
          return { content: 'done', toolCalls: [] };
        }
      },
      []
    );
    // The worker's loop: same predicate shape execution-plane/src/worker.ts
    // composes into canServeRun (graph partition omitted here). Neither the
    // adoption scan (recover) nor step may pick the run up.
    const worker = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: [modelTarget],
      canServeRun: (run) => runToolsServableLocally(run, [modelTarget])
    });
    expect(await worker.recover()).toBe(0);
    await worker.step(submitted.run.id);
    await worker.dispatchAll();
    expect((await store.getRun(submitted.run.id))?.status).toBe('pending');
    expect(modelCalls).toBe(0);

    // The API's loop over the SAME ledger mounts the browser target and
    // therefore adopts (pending → running) and advances the run.
    const apiTargets = [modelTarget, answeringTarget('api-browser', 'browser.')];
    const api = new AgentRunService({
      store,
      scope,
      authority: 'test',
      targets: apiTargets,
      driver: defaultAgentDriver,
      canServeRun: (run) => runToolsServableLocally(run, apiTargets)
    });
    await api.recover();
    await api.step(submitted.run.id);
    await api.dispatchAll();
    const after = await store.getRun(submitted.run.id);
    expect(after?.status).not.toBe('pending');
    expect(modelCalls).toBe(1);
  });
});

describe('capability ownership: session lane admission gate', () => {
  it('admits a restricted service turn and rechecks a changed queue after claiming', async () => {
    const research = { id: 'research-input', actorType: 'service', actorId: 'meeting-research' };
    const human = { id: 'human-input', actorType: 'human', actorId: 'alice' };
    let head = research;
    const requeued: string[] = [];
    const admission = {
      canExecuteSession: async () => true,
      listInputs: async () => [head],
      claimNextQueued: async () => ({ input: head }),
      requeueIfUnclaimed: async (_scope: unknown, _session: string, inputId: string) => {
        requeued.push(inputId);
        return true;
      }
    } as unknown as SessionAdmissionStore;
    const gated = createCapabilityGatedAdmission({
      admission,
      mainlineFacts: async () => null,
      firstTurnCapabilities: () => ['skill.list_installed'],
      firstInputCapabilities: (input) =>
        input.actorType === 'service' && input.actorId === 'meeting-research'
          ? ['meeting.transcript.read']
          : null,
      canServeCapabilities: (capabilities) =>
        capabilities.every((id) => id === 'meeting.transcript.read')
    });
    expect(await gated.canExecuteSession!(scope, 'session')).toBe(true);
    expect(
      (await gated.claimNextQueued(scope, 'session', 'unknown', 'first', new Date()))?.input.id
    ).toBe('research-input');
    // The previously eligible research input was withdrawn before the claim.
    head = human;
    expect(
      await gated.claimNextQueued(scope, 'session', 'unknown', 'changed', new Date())
    ).toBeNull();
    expect(requeued).toEqual(['human-input']);
    expect(await gated.canExecuteSession!(scope, 'session')).toBe(false);
  });

  const factsWithTools = (tools: readonly { capability: string }[]): RunFacts =>
    ({
      runId: 'main-run',
      status: 'running',
      executionKind: 'legacy',
      runRole: 'root',
      tools,
      output: null,
      failure: null
    }) as RunFacts;

  it('gates only canExecuteSession; every other admission method forwards bound', async () => {
    let scans = 0;
    class FakeAdmission {
      private readonly marker = 'bound-through-proxy';
      async canExecuteSession(): Promise<boolean> {
        return this.marker === 'bound-through-proxy';
      }
      async scanSessionsNeedingAdvance(): Promise<Array<{ sessionId: string; tenantId: string }>> {
        expect(this.marker).toBe('bound-through-proxy');
        scans++;
        return [];
      }
    }
    const admission = new FakeAdmission() as unknown as SessionAdmissionStore;
    const gated = requiredAdmission({
      admission,
      mainlineFacts: async () => factsWithTools([{ capability: 'browser.navigate' }]),
      canServeCapabilities: () => true
    });
    // Non-gated methods forward to the real instance with correct `this`.
    expect(await gated.scanSessionsNeedingAdvance(10)).toEqual([]);
    expect(scans).toBe(1);
    // The inner ownership check still runs through the same instance.
    expect(await gated.canExecuteSession({ tenantId: 'local' }, 'session-1')).toBe(true);
  });

  it('a browser mainline is advanceable only by a process that serves its tool face', async () => {
    const inner: SessionAdmissionStore = {
      canExecuteSession: async () => true
    } as unknown as SessionAdmissionStore;
    const browserMainline = async () =>
      factsWithTools([{ capability: 'model.generate' }, { capability: 'browser.navigate' }]);
    const workerGate = requiredAdmission({
      admission: inner,
      mainlineFacts: browserMainline,
      canServeCapabilities: (capabilities) =>
        capabilities.every((capability) => capability === 'model.generate')
    });
    const apiGate = requiredAdmission({
      admission: inner,
      mainlineFacts: browserMainline,
      canServeCapabilities: () => true
    });
    expect(await workerGate.canExecuteSession({ tenantId: 'local' }, 'session-1')).toBe(false);
    expect(await apiGate.canExecuteSession({ tenantId: 'local' }, 'session-1')).toBe(true);
  });

  it('inner ownership refusal passes through; the undeclared first-turn window stays open', async () => {
    const refusing: SessionAdmissionStore = {
      canExecuteSession: async () => false
    } as unknown as SessionAdmissionStore;
    const gate = requiredAdmission({
      admission: refusing,
      // First-turn window: no mainline run bound yet and the composition
      // declares no intended face — the gate must not invent one.
      mainlineFacts: async () => null,
      canServeCapabilities: () => false
    });
    expect(await gate.canExecuteSession({ tenantId: 'local' }, 'session-1')).toBe(false);

    const allowing: SessionAdmissionStore = {
      canExecuteSession: async () => true
    } as unknown as SessionAdmissionStore;
    const firstTurn = requiredAdmission({
      admission: allowing,
      mainlineFacts: async () => null,
      canServeCapabilities: () => false
    });
    expect(await firstTurn.canExecuteSession({ tenantId: 'local' }, 'session-1')).toBe(true);
  });

  it('a declared deployment face gates first turns: the worker refuses, the capable process claims', async () => {
    const allowing: SessionAdmissionStore = {
      canExecuteSession: async () => true
    } as unknown as SessionAdmissionStore;
    // The worker wiring: browserUse composed on the API ⇒ the deployment's
    // first-turn face includes browser.* this worker cannot serve.
    const deploymentFace = ['model.generate', 'browser.open', 'browser.observe'];
    const workerGate = requiredAdmission({
      admission: allowing,
      mainlineFacts: async () => null,
      firstTurnCapabilities: () => deploymentFace,
      canServeCapabilities: (capabilities) =>
        capabilities.every((capability) => capability === 'model.generate')
    });
    expect(await workerGate.canExecuteSession({ tenantId: 'local' }, 'session-1')).toBe(false);

    // The API serves the full face and still claims the first turn.
    const apiGate = requiredAdmission({
      admission: allowing,
      mainlineFacts: async () => null,
      firstTurnCapabilities: () => deploymentFace,
      canServeCapabilities: () => true
    });
    expect(await apiGate.canExecuteSession({ tenantId: 'local' }, 'session-1')).toBe(true);

    // A browser-less deployment declares an empty intended face: the worker's
    // first turns keep advancing (no convergence cost without browser).
    const browserless = requiredAdmission({
      admission: allowing,
      mainlineFacts: async () => null,
      firstTurnCapabilities: () => [],
      canServeCapabilities: (capabilities) =>
        capabilities.every((capability) => capability === 'model.generate')
    });
    expect(await browserless.canExecuteSession({ tenantId: 'local' }, 'session-1')).toBe(true);
  });

  it('uses an intact queued binding before the broader deployment face and refuses changed or foreign bindings', async () => {
    const binding = buildExecutionBinding({
      principal: {
        ...scope,
        subject: { kind: 'user', id: 'owner' },
        source: 'http-session',
        delegatedBy: null
      },
      agent: null,
      model: null,
      tools: [
        {
          capability: 'meeting.transcript.read',
          capabilityVersion: '1.0.0',
          plugin: null,
          operations: []
        }
      ],
      skills: [],
      budget,
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    let current = binding;
    let owned = true;
    const gate = requiredAdmission({
      admission: { canExecuteSession: async () => owned } as unknown as SessionAdmissionStore,
      mainlineFacts: async () => null,
      firstTurnBinding: async () => current,
      firstTurnCapabilities: () => ['browser.open'],
      canServeCapabilities: (tools) => tools.every((tool) => tool === 'meeting.transcript.read')
    });
    expect(await gate.canExecuteSession(scope, 'session')).toBe(true);
    expect(await gate.canExecuteSession({ tenantId: 'another' }, 'session')).toBe(false);
    current = { ...binding, tools: [] };
    expect(await gate.canExecuteSession(scope, 'session')).toBe(false);
    current = buildExecutionBinding({
      ...binding,
      tools: [{ ...binding.tools[0]!, capability: 'browser.open' }]
    });
    expect(await gate.canExecuteSession(scope, 'session')).toBe(false);
    current = binding;
    owned = false;
    expect(await gate.canExecuteSession(scope, 'session')).toBe(false);
  });

  it('rechecks the binding of the claimed input instead of borrowing the next queued binding', async () => {
    const binding = buildExecutionBinding({
      principal: {
        ...scope,
        subject: { kind: 'user', id: 'owner' },
        source: 'http-session',
        delegatedBy: null
      },
      agent: null,
      model: null,
      tools: [
        {
          capability: 'meeting.transcript.read',
          capabilityVersion: '1.0.0',
          plugin: null,
          operations: []
        }
      ],
      skills: [],
      budget,
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    const pending = { id: 'pending', authorityCeiling: { executionBinding: binding } };
    const claimed = {
      id: 'claimed',
      authorityCeiling: {
        executionBinding: buildExecutionBinding({
          ...binding,
          tools: [{ ...binding.tools[0]!, capability: 'browser.open' }]
        })
      }
    };
    const requeued: string[] = [];
    const gated = createCapabilityGatedAdmission({
      admission: {
        canExecuteSession: async () => true,
        claimNextQueued: async () => ({ input: claimed }),
        requeueIfUnclaimed: async (_scope: unknown, _session: string, inputId: string) => {
          requeued.push(inputId);
          return true;
        }
      } as unknown as SessionAdmissionStore,
      mainlineFacts: async () => null,
      firstTurnBinding: async (_scope, _sessionId, input) =>
        ((input ?? pending).authorityCeiling as { executionBinding: typeof binding })
          .executionBinding,
      firstTurnCapabilities: () => ['browser.open'],
      canServeCapabilities: (tools) => tools.every((tool) => tool === 'meeting.transcript.read')
    });
    expect(await gated.canExecuteSession!(scope, 'session')).toBe(true);
    expect(
      await gated.claimNextQueued(scope, 'session', 'unknown', 'changed', new Date())
    ).toBeNull();
    expect(requeued).toEqual(['claimed']);
  });
});
