import { expect, it, vi } from 'vitest';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  buildExecutionBinding,
  modelSemanticDigest
} from '@keeco/agent-runtime';
import { createAgentRunSessionExecutionPort } from '@keeco/execution-plane';

it.each(['delivered', 'steer_not_supported'] as const)(
  'records the actual Session steer delivery outcome while the model is active: %s',
  async (outcome) => {
    const scope = { tenantId: 'tenant', workspaceId: 'workspace' };
    const principal = {
      ...scope,
      subject: { kind: 'user' as const, id: 'owner' },
      source: 'http-session' as const,
      delegatedBy: null
    };
    const model = {
      identifier: 'test-model',
      modelCatalogId: 'catalog',
      routeId: 'route-id',
      providerId: 'provider',
      routeProtocol: 'openai.chat' as const,
      upstreamModelId: 'test-model',
      providerBaseUrl: 'https://test.invalid'
    };
    const binding = buildExecutionBinding({
      principal,
      agent: null,
      model: { ...model, semanticDigest: modelSemanticDigest(model) },
      tools: [],
      skills: [],
      budget: { maxCalls: 4, maxAttemptsPerCall: 1, runDeadlineMs: 60000 },
      targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
      compilerVersion: 'execution-binding-compiler/v1'
    });
    let entered = false;
    let modelCalls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runStore = new InMemoryRunStore();
    const runs = new AgentRunService({
      store: runStore,
      authority: 'test',
      scope,
      resolver: { resolveForSubmission: async () => ({ ok: true, binding }) },
      targets: [
        new LocalTrustedTarget(
          {
            id: 'test-model',
            generate: async () => {
              modelCalls++;
              entered = true;
              await gate;
              return { content: 'completed', toolCalls: [] };
            }
          },
          []
        )
      ]
    });
    const submitted = await runs.submit(
      { idempotencyKey: 'initial', prompt: 'initial', tools: [] },
      { principal }
    );
    if (submitted.outcome !== 'created') throw new Error(submitted.outcome);
    const runId = submitted.run.id;
    const port = createAgentRunSessionExecutionPort({
      runs,
      runStore,
      workspaceId: scope.workspaceId,
      nativeTools: [],
      steer: {
        deliver: async (input) => {
          if (outcome === 'steer_not_supported') return outcome;
          const result = await runs.steerInput(input.runId, input);
          return result.outcome === 'appended' ? 'delivered' : 'delivery_refused';
        }
      }
    });
    const draining = runs.dispatchAll();
    try {
      await vi.waitFor(() => expect(entered).toBe(true));
      const input = {
        idempotencyKey: 'steer',
        sessionId: 'session',
        inputId: 'steer-input',
        prompt: '补充要求',
        kind: 'steer' as const,
        targetRunId: runId,
        actor: {
          type: 'human' as const,
          id: 'owner',
          authorityCeiling: { ...scope, executionBinding: binding }
        }
      };
      const expected =
        outcome === 'delivered'
          ? { outcome: 'duplicate', runId }
          : { outcome: 'refused', reason: outcome };
      expect(await port.submitRun(input)).toEqual(expected);
      expect(await port.submitRun(input)).toEqual(expected);
      if (outcome === 'delivered')
        expect((await runStore.getRun(runId))?.driverState).toMatchObject({
          pendingSteers: [{ inputId: 'steer-input', text: '补充要求' }],
          transcript: [{ role: 'user', content: 'initial' }]
        });
      else expect((await runStore.getRun(runId))?.driverState).not.toHaveProperty('adoptedSteers');
      expect(await runStore.listRuns(scope, { limit: 10 })).toHaveLength(1);
    } finally {
      release();
      await draining;
      await runs.quiesce();
    }
    expect(modelCalls).toBe(1);
    expect((await runStore.getRun(runId))?.driverState).not.toHaveProperty('adoptedSteers');
  }
);
