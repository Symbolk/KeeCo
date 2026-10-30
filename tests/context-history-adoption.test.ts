import { createServer } from 'node:http';
import { Context } from '@keeco/cordis';
import { describe, expect, it, vi } from 'vitest';
import { agentContextPlugin } from '@keeco/agent-context';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  OpenAIChatModelAdapter,
  createContextPackManifest,
  assertContextPackInput,
  validateModelDispatch,
  generateWithEmptyCompletionRetry,
  referenceRequestFacts,
  sessionContextTranscript,
  type AgentContextAssemblyRequest,
  type RunRecord,
  type ModelGenerateRequest
} from '@keeco/agent-runtime';
import { officeHistoryStrategy, officeHistoryFactsStrategy } from '@keeco/execution-plane';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function fixture(version: 'office-history-v1' | 'office-history-v2' = 'office-history-v1') {
  const f = await evidenceFixture(
    version === 'office-history-v2' ? 'original arguments 😀'.repeat(1000) : 'new body'
  );
  const ctx = new Context();
  const fiber = ctx.plugin(agentContextPlugin, {
    strategy: version,
    contributorTimeoutMs: 100
  });
  await fiber;
  const remove = ctx.agentContext.addStrategy(
    (version === 'office-history-v2' ? officeHistoryFactsStrategy : officeHistoryStrategy)(
      { getRun: async () => f.run },
      f.reader
    )
  );
  const request: AgentContextAssemblyRequest = {
    runId: f.run.id,
    iteration: 1,
    sessionId: 'session',
    scope: { tenantId: 'tenant', workspaceId: 'workspace' },
    principal: f.run.input.principal!,
    transcript: sessionContextTranscript([f.section]),
    historicalEvidence: [f.evidence],
    tools: [
      {
        id: 'session.evidence.read',
        inputSchema: {
          type: 'object',
          properties: { part: { type: 'string', enum: ['receipt', 'arguments'] } }
        }
      }
    ]
  };
  return { ...f, ctx, fiber, request, remove };
}

describe('historical projection adoption', () => {
  it('carries the same adoption manifest through Graph model preparation', async () => {
    const f = await fixture();
    try {
      const tool = {
        capability: 'session.evidence.read',
        capabilityVersion: '1.0.0',
        plugin: null,
        operations: []
      };
      const run = {
        ...f.run,
        binding: { ...f.run.binding, graph: {}, tools: [tool], skills: [] }
      } as unknown as RunRecord;
      const service = new AgentRunService({
        store: new InMemoryRunStore(),
        authority: 'test',
        scope: f.request.scope!,
        targets: [
          new LocalTrustedTarget(
            { id: 'fixture', generate: async () => ({ content: 'done', toolCalls: [] }) },
            [
              {
                id: tool.capability,
                version: tool.capabilityVersion,
                sideEffect: 'none',
                inputSchema: f.request.tools![0]!.inputSchema!,
                run: async () => ({})
              }
            ]
          )
        ],
        context: f.ctx.agentContext
      });
      const prepared = await service.prepareGraphAgentModel(
        run,
        [{ role: 'user', content: 'continue' }],
        1,
        [tool],
        ['node instructions']
      );
      expect(prepared).toHaveProperty(
        'context.pack.historyAdoption.version',
        'agent-history-adoption-v1'
      );
      expect(prepared).toHaveProperty('context.compactedEntryCount', 1);
    } finally {
      await f.fiber.dispose();
    }
  });

  it.each(['timeout', 'cancel', 'release', 'replacement'] as const)(
    'bounds validation lifetime: %s',
    async (mode) => {
      const f = await fixture();
      try {
        const adoption = (await f.ctx.agentContext.assemble(f.request)).historyAdoption!;
        f.remove();
        let entered!: () => void;
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        let finish!: () => void;
        let seenSignal: AbortSignal | undefined;
        const remove = f.ctx.agentContext.addStrategy({
          id: 'office-history-v1',
          version: 'office-history-v1',
          project: async () => [],
          validate: async (request) => {
            seenSignal = request.signal;
            entered();
            await new Promise<void>((resolve) => {
              finish = resolve;
            });
          }
        });
        const controller = new AbortController();
        const promise = f.ctx.agentContext.validateHistory(
          { ...referenceRequestFacts(f.request), signal: controller.signal },
          adoption
        );
        const failed = expect(promise).rejects.toThrow();
        await started;
        if (mode === 'cancel') controller.abort(new Error('cancelled'));
        if (mode === 'release') f.ctx.agentContext.release();
        if (mode === 'replacement') {
          remove();
          f.ctx.agentContext.addStrategy({
            id: 'office-history-v1',
            version: 'office-history-v1',
            project: async () => [],
            validate: async () => {}
          });
          finish();
        }
        await failed;
        if (mode !== 'replacement') expect(seenSignal?.aborted).toBe(true);
        finish();
      } finally {
        await f.fiber.dispose();
      }
    }
  );

  it('persists compact identity facts and validates the exact projected input', async () => {
    const f = await fixture();
    try {
      const output = await f.ctx.agentContext.assemble(f.request);
      const adoption = output.historyAdoption!;
      // Four-module separation §8 换 Context 策略: the adopted strategy
      // identity rides the persisted adoption record, so a later projection
      // revision is detectable from the manifest alone.
      expect(adoption.strategy).toEqual({
        id: 'office-history-v1',
        version: 'office-history-v1'
      });
      expect(adoption.entries).toHaveLength(1);
      expect(JSON.stringify(adoption)).not.toContain('正文');
      expect(JSON.stringify(adoption)).not.toContain('new body');
      const input = { transcript: output.transcript, tools: [...f.request.tools!] };
      const pack = createContextPackManifest(input, {
        strategyVersion: output.strategyVersion,
        historyAdoption: adoption
      });
      await expect(
        f.ctx.agentContext.validateHistory(
          referenceRequestFacts(f.request),
          JSON.parse(JSON.stringify(adoption))
        )
      ).resolves.toBeUndefined();
      await expect(validateModelDispatch({ ...input, contextPack: pack })).rejects.toThrow(
        'context_adoption_validator_unavailable'
      );
      const changed = structuredClone(input);
      changed.transcript[1]!.content = 'forged receipt';
      expect(() =>
        createContextPackManifest(changed, {
          strategyVersion: output.strategyVersion,
          historyAdoption: adoption
        })
      ).toThrow('context_history_projection_mismatch');
      expect(() => assertContextPackInput(changed, pack)).toThrow('context_pack_input_mismatch');
      await expect(
        f.ctx.agentContext.validateHistory(
          { ...referenceRequestFacts(f.request), runId: 'other' },
          adoption
        )
      ).rejects.toThrow('context_history_adoption_mismatch');
    } finally {
      await f.fiber.dispose();
    }
  });

  it.each([
    'revoked',
    'unsupported',
    'changed-arguments',
    'changed-projection',
    'removed-strategy'
  ] as const)('refuses %s after assembly', async (mode) => {
    const f = await fixture();
    try {
      const adoption = (await f.ctx.agentContext.assemble(f.request)).historyAdoption!;
      if (mode === 'revoked') f.authorizeSource.mockResolvedValue(false);
      if (mode === 'unsupported') f.authorizeSource.mockResolvedValue('unsupported');
      if (mode === 'removed-strategy') f.remove();
      if (mode === 'changed-arguments') {
        const original = await f.getCall();
        const trace = original as { invocation: { arguments: string } };
        trace.invocation.arguments = '{}';
        f.getCall.mockResolvedValue(trace);
      }
      const altered = structuredClone(adoption);
      if (mode === 'changed-projection')
        Object.assign(altered.entries[0]!, { projectedDigest: 'sha256:' + '0'.repeat(64) });
      await expect(
        f.ctx.agentContext.validateHistory(referenceRequestFacts(f.request), altered)
      ).rejects.toThrow();
    } finally {
      await f.fiber.dispose();
    }
  });

  it.each(['office-history-v1', 'office-history-v2'] as const)(
    'rechecks Office authority on the actual explicit HTTP retry path: %s',
    async (version) => {
      const f = await fixture(version);
      let received = 0;
      const server = createServer((_request, response) => {
        received++;
        f.authorizeSource.mockResolvedValue(false);
        response.setHeader('content-type', 'application/json');
        response.end(
          JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] })
        );
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Missing address');
        const output = await f.ctx.agentContext.assemble(f.request);
        const request: ModelGenerateRequest = {
          transcript: output.transcript,
          tools: [...f.request.tools!],
          beforeDispatch: async () =>
            f.ctx.agentContext.validateHistory(
              referenceRequestFacts(f.request),
              output.historyAdoption!
            )
        };
        request.contextPack = createContextPackManifest(request, {
          strategyVersion: output.strategyVersion,
          historyAdoption: output.historyAdoption!
        });
        const adapter = new OpenAIChatModelAdapter({
          baseUrl: `http://127.0.0.1:${address.port}`,
          model: 'fixture',
          apiKey: 'fixture',
          timeoutMs: 1000
        });
        await expect(
          generateWithEmptyCompletionRetry((input) => adapter.generate(input), request)
        ).rejects.toMatchObject({ code: 'provider_empty_completion' });
        expect(received).toBe(1);
        await expect(
          generateWithEmptyCompletionRetry((input) => adapter.generate(input), request)
        ).rejects.toThrow('source_denied');
        expect(received).toBe(1);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await f.fiber.dispose();
      }
    }
  );

  it.each(['valid', 'revoked', 'missing-validator', 'missing-manifest'] as const)(
    'uses durable history adoption when another runtime resumes a queued call: %s',
    async (mode) => {
      const f = await evidenceFixture();
      const ctx = new Context();
      const fiber = ctx.plugin(agentContextPlugin, { strategy: 'fixture' });
      await fiber;
      let valid = true;
      const validate = vi.fn(async () => {
        if (!valid) throw new Error('source_revoked');
      });
      ctx.agentContext.addStrategy({
        id: 'fixture',
        version: 'fixture-v1',
        validate,
        async project(request) {
          return (request.historicalEvidence ?? []).map((evidence) => ({
            toolCallId: evidence.toolCallId,
            expectedContent: evidence.content,
            content: 'historical reference'
          }));
        }
      });
      const store = new InMemoryRunStore();
      vi.spyOn(store, 'revalidateSessionRun').mockResolvedValue({ ok: true });
      const generate = vi.fn(async () => ({ content: 'done', toolCalls: [] }));
      const options = {
        store,
        authority: 'test',
        scope: { tenantId: 'tenant', workspaceId: 'workspace' },
        context: {
          assemble: async (request: AgentContextAssemblyRequest) => {
            const result = await ctx.agentContext.assemble(request);
            if (mode === 'missing-manifest') delete result.historyAdoption;
            return result;
          },
          ...(mode !== 'missing-validator'
            ? { validateHistory: ctx.agentContext.validateHistory.bind(ctx.agentContext) }
            : {})
        },
        targets: [new LocalTrustedTarget({ id: 'test', generate }, [])]
      };
      try {
        const submitted = await new AgentRunService(options).submit(
          { idempotencyKey: 'history-recovery', prompt: 'continue' },
          { principal: null, sessionContext: f.run.input.sessionContext! }
        );
        if (submitted.outcome === 'refused') throw new Error(submitted.reason);
        const call = (await store.listCalls(submitted.run.id))[0]!;
        expect(call.input.context).toHaveProperty('compactedEntryCount', 1);
        if (mode !== 'missing-manifest')
          expect(call.input.context).toHaveProperty(
            'pack.historyAdoption.version',
            'agent-history-adoption-v1'
          );
        if (mode === 'revoked') valid = false;
        await new AgentRunService(options).dispatchAll();
        expect(generate).toHaveBeenCalledTimes(mode === 'valid' ? 1 : 0);
        expect((await store.listCalls(submitted.run.id))[0]!.status).toBe(
          mode === 'valid' ? 'succeeded' : 'failed'
        );
        if (mode === 'valid' || mode === 'revoked')
          expect(validate.mock.calls.length).toBeGreaterThan(1);
      } finally {
        await fiber.dispose();
      }
    }
  );
});
