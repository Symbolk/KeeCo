import { describe, expect, it, vi } from 'vitest';
import { createReferenceAssembly, ReferenceMaterialChangedError } from '@keeco/agent-runtime';
import {
  AgentRunOrchestrator,
  HarnessBootstrap,
  registerReferenceComposer
} from '@keeco/execution-plane';
import type { ToolRuntime } from '@keeco/harness/runtime/tools';
import type { LlmRuntime } from '@keeco/harness/runtime/models';
import type { GenerateOptions } from '@keeco/harness/runtime/types';
import {
  FixtureSessionTable,
  MemoryRunLedger,
  ScriptedGovernedClient,
  createMemoryPersistencePlugin,
  fixtureResolver,
  invocationFor
} from './fixtures/dsh-run-path/helpers.js';

describe('native in-process input refresh', () => {
  it.each([
    'update',
    'twice',
    'exhausted',
    'after-tool',
    'entered',
    'revoked',
    'assembly-failed',
    'false-change',
    'message-only',
    'deadline'
  ] as const)('handles %s without manufacturing a provider retry', async (mode) => {
    const table = new FixtureSessionTable();
    const ledger = new MemoryRunLedger({ table });
    const client = new ScriptedGovernedClient(ledger.events);
    const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'live-refresh' });
    const orchestrator = new AgentRunOrchestrator({ bootstrap, ledger });
    let version = 0,
      falseChange = false;
    let refreshedCallId: string | undefined;
    let originalAttempt: string | undefined;
    let capturedContinuation: GenerateOptions | undefined;
    const clockBase = Date.now();
    const clockSpy = mode === 'deadline' ? vi.spyOn(Date, 'now') : undefined;
    const tool = vi.fn(async () => null);
    const begin = ledger.beginDispatch.bind(ledger);
    const beginSpy = vi.spyOn(ledger, 'beginDispatch').mockImplementation(async (input) => {
      const result = await begin(input);
      if (
        input.deferModelEntry &&
        !refreshedCallId &&
        (mode !== 'after-tool' || client.calls.length > 0)
      ) {
        refreshedCallId = input.callId;
        originalAttempt = input.attemptId;
        if (mode !== 'entered' && mode !== 'false-change') version++;
        if (mode === 'false-change') falseChange = true;
      }
      return result;
    });
    const replace = ledger.replacePreparedModelInput.bind(ledger);
    const replaceSpy = vi
      .spyOn(ledger, 'replacePreparedModelInput')
      .mockImplementation(async (input) => {
        const result = await replace(input);
        if (result && (mode === 'exhausted' || (mode === 'twice' && version === 1))) version++;
        return result;
      });
    if (mode === 'after-tool') {
      const generate = client.generate.bind(client);
      vi.spyOn(client, 'generate').mockImplementationOnce(async (request) => ({
        ...(await generate(request)),
        toolCalls: [{ id: 'completed-effect', name: 'effect', arguments: '{}' }]
      }));
    }
    if (mode === 'entered')
      vi.spyOn(client, 'generate').mockImplementation(async (request) => {
        client.calls.push(request);
        throw new ReferenceMaterialChangedError('memory');
      });
    try {
      const generation = await bootstrap.mount({
        role: 'api',
        publicationId: 'publication',
        ownerId: 'live-refresh',
        entries: [{ id: 'persistence', name: 'live-refresh-persistence' }],
        moduleResolver: fixtureResolver(
          new Map([
            [
              'live-refresh-persistence',
              createMemoryPersistencePlugin('live-refresh-persistence', [], table)
            ]
          ])
        )
      });
      generation.internalContext().provide('approval', {
        check: async (execution) =>
          execution.name === 'effect'
            ? { kind: 'allow' as const }
            : { kind: 'deny' as const, reason: 'outside refresh fixture grant' },
        request: async () => {
          throw new Error('No approval interaction expected');
        }
      });
      (generation.internalContext().get('tools') as ToolRuntime).register({
        name: 'effect',
        description: 'A durable completed effect',
        sideEffect: 'idempotent',
        parameters: { type: 'object', additionalProperties: false },
        output: { schema: { type: 'null' }, render: () => [] },
        execute: tool
      });
      generation.internalContext().on('llm/stream', async function* (options, next) {
        if (options.inputRefreshContinuation) capturedContinuation = options;
        yield* next();
      });
      registerReferenceComposer(
        generation.internalContext(),
        {
          assembleReferences: async (request) => {
            if (mode === 'deadline' && version > 0) clockSpy!.mockReturnValue(clockBase + 61_000);
            if (mode === 'assembly-failed' && version > 0) throw new Error('source unavailable');
            return createReferenceAssembly(request, [
              { id: 'memory', version: '1', content: `material-v${version}` }
            ]);
          },
          validateReferences: async (_request, assembly) => {
            if (falseChange) {
              falseChange = false;
              throw new ReferenceMaterialChangedError('memory');
            }
            if (assembly.references[0]?.content !== `material-v${version}`) {
              if (mode === 'revoked') throw new Error('source authorization revoked');
              if (mode === 'message-only') throw new Error('context_reference_material_changed');
              throw new ReferenceMaterialChangedError('memory');
            }
          }
        },
        { required: true, requestFor: async (_context, signal) => ({ runId: 'run', signal }) }
      );
      bootstrap.registerGovernedRoutes({
        routes: { governed: { name: 'Fixture' } },
        clientFor: () => client,
        resolveInvocation: async (input) => {
          const ownership = await ledger.resolveRunForSession(input.sessionId!);
          return ownership ? invocationFor(ownership, input.callId) : null;
        }
      });
      ledger.seedRun('run');
      const selected = await orchestrator.selectOrCreate({
        ownership: {
          tenantId: 'tenant',
          conversationId: 'conversation',
          runId: 'run',
          runtimeSessionId: 'session',
          publicationId: 'publication',
          generationId: 'generation',
          createdAt: new Date().toISOString()
        },
        agentOptions: { provider: 'governed', model: 'model' },
        ...(mode === 'deadline' ? { leaseMs: 120_000 } : {}),
        resume: false
      });
      if (selected.path !== 'bridge') throw new Error('expected native loop');
      await orchestrator.deliver('run', 'input', 'Keep the user constraints');
      await selected.run.whenIdle();
      const calls = await ledger.loadCorrelations('run');
      expect(calls).toHaveLength(mode === 'after-tool' ? 3 : 1);
      const refreshed = calls.find((call) => call.callId === refreshedCallId)!;
      expect(refreshed.attemptId).toBe(originalAttempt);
      expect(refreshed.modelInput!.entry!.attempts).toBe(1);
      expect(
        beginSpy.mock.calls.filter(([input]) => input.callId === refreshedCallId)
      ).toHaveLength(1);
      expect(tool).toHaveBeenCalledTimes(mode === 'after-tool' ? 1 : 0);
      const success = ['update', 'twice', 'after-tool'].includes(mode);
      expect(client.calls).toHaveLength(
        success ? (mode === 'after-tool' ? 2 : 1) : mode === 'entered' ? 1 : 0
      );
      if (success) {
        expect(refreshed.receipt?.outcome).toBe('succeeded');
        expect(ledger.inputState('run', 'input').processed).toBe(true);
        expect(refreshed.modelInput!.entry!.revisions).toHaveLength(mode === 'twice' ? 2 : 1);
        const request = JSON.stringify(client.calls.at(-1)!.transcript);
        expect(request).toContain(`material-v${version}`);
        expect(request).not.toContain('material-v0');
        expect(request).toContain('Keep the user constraints');
      } else if (mode === 'entered' || mode === 'revoked' || mode === 'message-only') {
        expect(refreshed.receipt?.outcome).toBe('failed');
        expect(replaceSpy).not.toHaveBeenCalled();
      } else {
        expect(refreshed.receipt).toBeUndefined();
        expect(ledger.inputState('run', 'input').processed).toBe(false);
        expect(refreshed.modelInput!.entry!.phase).toBe('prepared');
        expect(refreshed.modelInput!.entry!.revisions?.length ?? 0).toBe(
          mode === 'exhausted' ? 2 : 0
        );
      }
      expect(table.peek('session')!.filter((event) => event.type === 'turn/start')).toHaveLength(1);
      expect(
        table
          .peek('session')!
          .filter((event) => event.type === 'user/message' && event.data.source.kind === 'user')
      ).toHaveLength(1);
      if (mode === 'update') {
        expect(capturedContinuation).toBeDefined();
        const llm = generation.internalContext().get('llm') as LlmRuntime;
        const collect = async (options: GenerateOptions) => {
          for await (const chunk of llm.stream(options)) void chunk;
        };
        await expect(collect(capturedContinuation!)).rejects.toThrow(
          'native_model_continuation_invalid'
        );
        await expect(
          collect({ ...capturedContinuation!, inputRefreshContinuation: {} })
        ).rejects.toThrow('native_model_continuation_invalid');
        expect(client.calls).toHaveLength(1);
      }
    } finally {
      clockSpy?.mockRestore();
      beginSpy.mockRestore();
      replaceSpy.mockRestore();
      await orchestrator.dispose();
      await bootstrap.close();
    }
  });
});
