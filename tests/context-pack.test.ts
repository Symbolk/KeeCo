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
  assertContextPackInvocation,
  createReferenceAssembly,
  projectReferenceAssembly,
  generateWithEmptyCompletionRetry,
  validateModelDispatch,
  type ModelGenerateRequest
} from '@keeco/agent-runtime';

describe('portable ContextPack adoption', () => {
  it('refuses references without a live validator and cancels a stalled validation', async () => {
    const references = createReferenceAssembly({ runId: 'run' }, [
      { id: 'memory', version: '1', content: 'private' }
    ]);
    const request: ModelGenerateRequest = {
      transcript: projectReferenceAssembly({ runId: 'run' }, references).transcript,
      tools: []
    };
    request.contextPack = createContextPackManifest(request, {
      strategyVersion: 'full',
      references
    });
    await expect(validateModelDispatch(request)).rejects.toThrow(
      'context_adoption_validator_unavailable'
    );
    const controller = new AbortController();
    request.beforeDispatch = async () => {
      controller.abort(new Error('adoption_cancelled'));
      await new Promise<void>(() => {});
    };
    await expect(validateModelDispatch(request, controller.signal)).rejects.toThrow(
      'adoption_cancelled'
    );
  });

  it('survives JSONB key reordering, but rejects changed input or a removed reference', () => {
    const references = createReferenceAssembly({ runId: 'run' }, [
      { id: 'memory', version: '1', content: 'literal {{x}}\n\n内容' }
    ]);
    const input: ModelGenerateRequest = {
      transcript: projectReferenceAssembly({ runId: 'run' }, references).transcript,
      tools: [
        {
          id: 'read',
          inputSchema: {
            type: 'object',
            properties: { b: { type: 'string' }, a: { type: 'number' } }
          }
        }
      ]
    };
    const pack = createContextPackManifest(input, { strategyVersion: 'full', references });
    const reordered: ModelGenerateRequest = {
      ...input,
      tools: [
        {
          inputSchema: {
            properties: { a: { type: 'number' }, b: { type: 'string' } },
            type: 'object'
          },
          id: 'read'
        }
      ]
    };
    expect(() => assertContextPackInput(reordered, JSON.parse(JSON.stringify(pack)))).not.toThrow();
    expect(() => assertContextPackInput({ ...input, instructions: ['forged'] }, pack)).toThrow(
      'context_pack_input_mismatch'
    );
    expect(() =>
      createContextPackManifest(
        { ...input, transcript: [] },
        { strategyVersion: 'full', references }
      )
    ).toThrow('context_pack_reference_missing');
    expect(pack.measurement.unit).toBe('utf8-json-bytes');
    expect(() =>
      assertContextPackInvocation(pack, {
        runId: 'other-run',
        callId: 'call',
        attemptId: 'attempt',
        generation: 1,
        bindingDigest: null,
        principal: {
          tenantId: 'tenant',
          workspaceId: 'workspace',
          subjectId: 'user',
          subjectKind: 'user',
          source: 'http-session'
        },
        modelIdentifier: null,
        modelCatalogId: null,
        modelSemanticDigest: null,
        agentReleaseId: null,
        tool: null
      })
    ).toThrow('context_pack_invocation_mismatch');
  });

  it('revalidates persisted sources when a different service resumes a queued call', async () => {
    const ctx = new Context(),
      fiber = ctx.plugin(agentContextPlugin, {});
    await fiber;
    let valid = true;
    ctx.agentContext.addContributor({
      id: 'memory',
      version: '1',
      contribute: async () => 'secret',
      validate: async () => {
        if (!valid) throw new Error('source_revoked');
      }
    });
    const store = new InMemoryRunStore();
    const generate = vi.fn(async () => ({ content: 'never', toolCalls: [] }));
    const options = {
      store,
      authority: 'test',
      scope: { tenantId: 'tenant', workspaceId: 'workspace' },
      context: ctx.agentContext,
      targets: [new LocalTrustedTarget({ id: 'test', generate }, [])]
    };
    try {
      const submitted = await new AgentRunService(options).submit({
        idempotencyKey: 'queued-adoption',
        prompt: 'task'
      });
      if (submitted.outcome === 'refused') throw new Error(submitted.reason);
      expect((await store.listCalls(submitted.run.id))[0]?.input.context).toHaveProperty(
        'pack.version',
        'context-pack-v1'
      );
      valid = false;
      await new AgentRunService(options).dispatchAll();
      expect(generate).not.toHaveBeenCalled();
      expect((await store.listCalls(submitted.run.id))[0]?.status).toBe('failed');
    } finally {
      await fiber.dispose();
    }
  });

  it('checks immediately before HTTP and rechecks again for an explicit caller retry', async () => {
    let received = 0,
      valid = false;
    const server = createServer((_request, response) => {
      received++;
      valid = false;
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          choices: [{ message: { content: '' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 0, total_tokens: 1 }
        })
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing address');
    const adapter = new OpenAIChatModelAdapter({
      baseUrl: `http://127.0.0.1:${address.port}`,
      model: 'fixture',
      apiKey: 'fixture',
      timeoutMs: 1000
    });
    const request: ModelGenerateRequest = {
      transcript: [{ role: 'user', content: 'private' }],
      tools: [],
      beforeDispatch: async () => {
        if (!valid) throw new Error('source_revoked');
      }
    };
    request.contextPack = createContextPackManifest(request, { strategyVersion: 'full' });
    try {
      await expect(adapter.generate(request)).rejects.toThrow('source_revoked');
      expect(received).toBe(0);
      valid = true;
      await expect(
        generateWithEmptyCompletionRetry((input) => adapter.generate(input), request)
      ).rejects.toMatchObject({ code: 'provider_empty_completion' });
      expect(received).toBe(1);
      await expect(
        generateWithEmptyCompletionRetry((input) => adapter.generate(input), request)
      ).rejects.toThrow('source_revoked');
      expect(received).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
});
