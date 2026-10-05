import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  type DriverTranscriptEntry,
  type ModelClient,
  type ModelGenerateRequest
} from '@keeco/agent-runtime';
import { agentContextPlugin } from '@keeco/agent-context';
import { monitorPlugin } from '@keeco/monitor';

/**
 * Narrows the round-20 submit union — these suites proceed on the run the
 * ledger accepted, so a refusal fails the test with its reason instead of a
 * TypeError on a missing property.
 */
const runOf = (submitted: Awaited<ReturnType<AgentRunService['submit']>>) => {
  if (submitted.outcome === 'refused')
    throw new Error(`submission refused: ${submitted.reason} (${submitted.message})`);
  return submitted.run;
};

describe('Agent execution context integration', () => {
  it('persists the original transcript while sending the plugin-derived view to the model', async () => {
    const cordis = new Context();
    const monitorFiber = cordis.plugin(monitorPlugin, { capacity: 16 });
    await monitorFiber;
    const contextFiber = cordis.plugin(agentContextPlugin, {
      maxCharacters: 512,
      summaryCharacters: 160
    });
    await contextFiber;

    const received: DriverTranscriptEntry[][] = [];
    const model: ModelClient = {
      id: 'context-recorder',
      async generate(request: ModelGenerateRequest) {
        received.push(structuredClone(request.transcript));
        return { content: 'assembled', toolCalls: [] };
      }
    };
    const store = new InMemoryRunStore();
    const service = new AgentRunService({
      store,
      targets: [new LocalTrustedTarget(model, [])],
      authority: 'local-test',
      scope: { tenantId: 'tenant-a', workspaceId: 'workspace-a' },
      context: cordis.agentContext
    });
    const prompt = `retain in ledger ${'x'.repeat(1_200)}`;
    const submitted = await service.submit({
      idempotencyKey: 'context-execution-0001',
      prompt,
      tools: []
    });
    await service.dispatchAll();

    expect(received).toHaveLength(1);
    expect(JSON.stringify(received[0]).length).toBeLessThanOrEqual(512);
    expect(received[0]?.[0]?.content).toContain('compacted_context');
    expect(received[0]?.[0]?.content).toContain('retain in ledger');
    const run = await store.getRun(runOf(submitted).id);
    expect(run?.driverState).toMatchObject({ transcript: [{ role: 'user', content: prompt }] });
    const calls = await store.listCalls(runOf(submitted).id);
    expect(calls[0]?.input.context).toMatchObject({
      strategyVersion: 'bounded-transcript-v1',
      sourceEntryCount: 1,
      compactedEntryCount: 1
    });

    await contextFiber.dispose();
    await monitorFiber.dispose();
  });

  it('fails the run before recording a model intent when context assembly fails', async () => {
    const store = new InMemoryRunStore();
    const model: ModelClient = {
      id: 'must-not-run',
      async generate() {
        throw new Error('model should not be called');
      }
    };
    const service = new AgentRunService({
      store,
      targets: [new LocalTrustedTarget(model, [])],
      authority: 'local-test',
      scope: { tenantId: 'tenant-a', workspaceId: 'workspace-a' },
      context: {
        async assemble() {
          throw new Error('context provider unavailable');
        }
      }
    });
    const submitted = await service.submit({
      idempotencyKey: 'context-failure-0001',
      prompt: 'must not reach the model',
      tools: []
    });

    const run = await store.getRun(runOf(submitted).id);
    expect(run?.status).toBe('failed');
    expect(run?.failure).toEqual({ code: 'internal_error', message: 'Context assembly failed' });
    expect(await store.listCalls(runOf(submitted).id)).toEqual([]);
  });
});
