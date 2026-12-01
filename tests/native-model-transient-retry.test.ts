/**
 * Governed model requests retry transient failures before a tool is declared.
 * Replacement streams reset uncommitted output and one durable dispatch
 * records the final result or the last failure after the retry budget.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentRunOrchestrator, GovernedLlmAdapter, HarnessBootstrap } from '@keeco/execution-plane';
import { isTransientProviderRefusal, ProviderHttpError } from '@keeco/model-adapters';
import { QuotaExceededError } from '@keeco/quota';
import {
  ModelAuthorityError,
  type ModelClient,
  type ModelGenerateRequest,
  type ModelResponse
} from '@keeco/agent-runtime';
import type { SessionModelRetry } from '@keeco/contracts';
import type { SessionClaimInput } from '@keeco/harness';
import { createUserMessage } from '@keeco/harness/runtime/types';
import type { GenerateOptions, StreamChunk } from '@keeco/harness/runtime/types';
import { readDeviceModelResponse } from '../apps/api/src/device-model-stream.js';
import {
  FixtureSessionTable,
  MemoryRunLedger,
  MemorySessionPersistence,
  createMemoryPersistencePlugin,
  fixtureResolver,
  invocationFor,
  until
} from './fixtures/dsh-run-path/helpers.js';

vi.mock('@keeco/model-adapters', async (importOriginal) => {
  const adapters = await importOriginal<typeof import('@keeco/model-adapters')>();
  return {
    ...adapters,
    // Exercise the real abortable wait with a small delay in this fixture.
    transientRetryDelay: (_retry: number, signal?: AbortSignal) =>
      adapters.transientRetryDelay(-10, signal)
  };
});

const ANSWER: ModelResponse = { content: 'ok', toolCalls: [] };
const refusal = (status: number) =>
  new ProviderHttpError('provider_http_error', status, `model provider HTTP ${status}`);
const connectedUnavailable = (request: ModelGenerateRequest): Promise<never> =>
  readDeviceModelResponse(
    new Response('{"type":"error","code":"connected_model_unavailable"}\n', {
      headers: { 'content-type': 'application/x-ndjson' }
    }),
    {
      signal: request.signal ?? new AbortController().signal,
      assertCurrent: async () => {},
      onProgress: () => {}
    }
  ).then(() => {
    throw new Error('expected the device stream to fail');
  });

type Script = (
  attempt: number,
  request: ModelGenerateRequest
) => ModelResponse | Promise<ModelResponse>;

/** A governed client whose provider decides each attempt from a script. */
class ScriptedClient implements ModelClient {
  readonly id = 'transient-retry-fixture';
  readonly calls: ModelGenerateRequest[] = [];
  script: Script = () => ANSWER;
  async generate(request: ModelGenerateRequest): Promise<ModelResponse> {
    this.calls.push(request);
    return this.script(this.calls.length, request);
  }
}

const options = (signal?: AbortSignal): GenerateOptions => ({
  provider: 'governed',
  model: 'transient-model',
  ...(signal ? { signal } : {}),
  messages: [
    createUserMessage({
      content: [{ type: 'text', text: 'Say ok' }],
      source: { kind: 'user' }
    })
  ]
});

const streamOf = (client: ScriptedClient, signal?: AbortSignal) =>
  new GovernedLlmAdapter(
    { governed: { name: 'transient refusal fixture route' } },
    () => client
  ).stream(options(signal));

const collect = async (source: AsyncIterable<StreamChunk>) => {
  const chunks: StreamChunk[] = [];
  for await (const chunk of source) chunks.push(chunk);
  return chunks;
};

const textOf = (chunks: readonly StreamChunk[]) =>
  chunks
    .filter(
      (chunk): chunk is Extract<StreamChunk, { type: 'block-end' }> =>
        chunk.type === 'block-end' && chunk.block.type === 'text'
    )
    .map((chunk) => (chunk.block.type === 'text' ? chunk.block.text : ''))
    .join('');

describe('transient refusal classification', () => {
  it.each([429, 503, 529])('treats HTTP %i as a transient refusal', (status) => {
    expect(isTransientProviderRefusal(refusal(status))).toBe(true);
  });

  it.each([400, 401, 403, 404, 408, 413, 422, 500, 501, 502, 504])(
    'leaves HTTP %i alone',
    (status) => {
      expect(isTransientProviderRefusal(refusal(status))).toBe(false);
    }
  );

  it('requires an unused request and a definite refusal', () => {
    expect(
      isTransientProviderRefusal(
        new ProviderHttpError('provider_http_error', 503, 'model provider HTTP 503', {
          promptTokens: 1,
          completionTokens: 0,
          totalTokens: 1
        })
      )
    ).toBe(false);
    for (const code of [
      'provider_timeout',
      'provider_unreachable',
      'provider_stream_interrupted',
      'provider_context_exceeded',
      'provider_authentication_failed'
    ] as const)
      expect(isTransientProviderRefusal(new ProviderHttpError(code, 503, code))).toBe(false);
    expect(isTransientProviderRefusal(new Error('provider_http_error'))).toBe(false);
    expect(isTransientProviderRefusal(undefined)).toBe(false);
  });

  it('only retries a device-model peer that reports rate limiting', () => {
    const limited = Object.assign(new Error('rate limited'), { code: 'provider_rate_limited' });
    const unavailable = Object.assign(new Error('unavailable'), {
      code: 'provider_service_unavailable'
    });
    expect(isTransientProviderRefusal(limited)).toBe(true);
    expect(isTransientProviderRefusal(unavailable)).toBe(false);
    expect(
      isTransientProviderRefusal(Object.assign(new Error('x'), { code: 'model_unavailable' }))
    ).toBe(false);
  });
});

describe('governed model dispatch', () => {
  it('answers from a retried attempt and streams only that attempt', async () => {
    const client = new ScriptedClient();
    client.script = (attempt) => (attempt === 1 ? Promise.reject(refusal(429)) : ANSWER);
    const chunks = await collect(streamOf(client));
    expect(client.calls).toHaveLength(2);
    expect(client.calls.map((request) => request.recoveryAttempt)).toEqual([undefined, 1]);
    expect(textOf(chunks)).toBe('ok');
    expect(chunks.filter((chunk) => chunk.type === 'finish')).toEqual([
      { type: 'finish', reason: { kind: 'stop' } }
    ]);
    expect(chunks.some((chunk) => chunk.type === 'stream-reset')).toBe(false);
  });

  it('gives up after ten retries with the last provider error', async () => {
    const client = new ScriptedClient();
    client.script = (attempt) => Promise.reject(refusal(attempt === 11 ? 429 : 503));
    await expect(collect(streamOf(client))).rejects.toMatchObject({
      code: 'provider_rate_limited',
      failure: { retryCount: 10, status: 429, message: 'model provider HTTP 429' }
    });
    expect(client.calls.map((request) => request.recoveryAttempt)).toEqual([
      undefined,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10
    ]);
  });

  it('resets streamed text before retrying an interrupted model response', async () => {
    const client = new ScriptedClient();
    client.script = (attempt, request) => {
      if (attempt > 1) return ANSWER;
      request.onDelta?.({ text: 'partial answer' });
      throw new ProviderHttpError('provider_stream_interrupted', 0, 'interrupted stream');
    };
    const chunks = await collect(streamOf(client));
    expect(chunks.filter((chunk) => chunk.type === 'stream-reset')).toHaveLength(1);
    expect(textOf(chunks)).toBe('ok');
    expect(client.calls).toHaveLength(2);
  });

  it('retries a connected model peer that returned a terminal server error', async () => {
    const client = new ScriptedClient();
    client.script = (attempt) => {
      if (attempt > 1) return ANSWER;
      throw Object.assign(new Error('provider_service_unavailable'), {
        code: 'provider_service_unavailable'
      });
    };
    expect(textOf(await collect(streamOf(client)))).toBe('ok');
    expect(client.calls).toHaveLength(2);
  });

  it.each(['provider_stream_interrupted', 'provider_timeout', 'provider_unreachable'] as const)(
    'does not retry %s after the provider reports usage',
    async (code) => {
      const client = new ScriptedClient();
      const usage = { promptTokens: 4, completionTokens: 2, totalTokens: 6 };
      client.script = (attempt) => {
        if (attempt > 1) return ANSWER;
        throw new ProviderHttpError(code, 0, code, usage);
      };
      await expect(collect(streamOf(client))).rejects.toMatchObject({ code, usage });
      expect(client.calls).toHaveLength(1);
    }
  );

  it('does not retry after a streamed tool declaration may have reached the scheduler', async () => {
    const client = new ScriptedClient();
    client.script = (_attempt, request) => {
      const call = { index: 0, id: 'example-1', name: 'example.read', arguments: '{}' };
      request.onDelta?.({ toolCall: call });
      request.onDelta?.({ toolCallComplete: call });
      throw new ProviderHttpError('provider_stream_interrupted', 0, 'interrupted stream');
    };
    await expect(collect(streamOf(client))).rejects.toMatchObject({
      code: 'provider_stream_interrupted'
    });
    expect(client.calls).toHaveLength(1);
  });

  it.each([400, 401, 404, 413])('does not repeat HTTP %i', async (status) => {
    const client = new ScriptedClient();
    client.script = () => Promise.reject(refusal(status));
    await expect(collect(streamOf(client))).rejects.toMatchObject({ status });
    expect(client.calls).toHaveLength(1);
  });

  it('stops waiting when the caller aborts', async () => {
    const client = new ScriptedClient();
    const controller = new AbortController();
    client.script = () => {
      setTimeout(() => controller.abort(), 0);
      return Promise.reject(refusal(429));
    };
    await expect(collect(streamOf(client, controller.signal))).rejects.toMatchObject({
      name: 'AbortError'
    });
    expect(client.calls).toHaveLength(1);
  });
});

describe('a bridged run meets a transient refusal', () => {
  const table = new FixtureSessionTable();
  const ledger = new MemoryRunLedger({ table });
  const client = new ScriptedClient();
  const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'transient-owner' });
  const retryFrames: { runId: string; progress: SessionModelRetry | null; calls: number }[] = [];
  const orchestrator = new AgentRunOrchestrator({
    bootstrap,
    ledger,
    preview: {
      publish(frame) {
        if (frame.modelRetry !== undefined) {
          retryFrames.push({
            runId: frame.runId,
            progress: frame.modelRetry,
            calls: client.calls.length
          });
        }
      }
    }
  });
  const backends: MemorySessionPersistence[] = [];

  const ownershipFor = (suffix: string): SessionClaimInput => ({
    tenantId: 'tenant-transient',
    conversationId: `conv-transient-${suffix}`,
    runId: `run-transient-${suffix}`,
    runtimeSessionId: `sess-transient-${suffix}`,
    publicationId: 'pub-transient',
    generationId: 'gen-transient',
    createdAt: new Date().toISOString()
  });

  /** Drive one input to a settled run; report the settlement, the attempts and the ledger. */
  const runToSettlement = async (suffix: string, script: Script) => {
    const ownership = ownershipFor(suffix);
    ledger.seedRun(ownership.runId);
    const settlements: {
      controlFailure?: string;
      failureCode?: string;
      failureRetryCount?: number;
    }[] = [];
    const selection = await orchestrator.selectOrCreate(
      {
        ownership,
        agentOptions: { provider: 'governed', model: 'transient-model' },
        resume: false
      },
      async (_runId, context) => {
        settlements.push(context);
      }
    );
    if (selection.path !== 'bridge') throw new Error('expected the bridge path');
    const before = client.calls.length;
    client.script = (attempt, request) => script(attempt - before, request);
    expect(await orchestrator.deliver(ownership.runId, 'initial', 'Say ok')).toBe(true);
    await selection.run.whenIdle();
    await until(() => settlements.length === 1, 2000);
    const events = selection.run.agent.session.workingEvents();
    return {
      controlFailure: settlements[0]?.controlFailure,
      failureCode: settlements[0]?.failureCode,
      failureRetryCount: settlements[0]?.failureRetryCount,
      attempts: client.calls.length - before,
      retryFrames: retryFrames
        .filter((frame) => frame.runId === ownership.runId)
        .map((frame) => ({ progress: frame.progress, calls: frame.calls - before })),
      modelCalls: ledger.correlationsOf(ownership.runId).filter((row) => row.kind === 'model'),
      turnEnd: events.findLast((event) => event.type === 'turn/end')?.data.reason,
      replies: events.filter((event) => event.type === 'assistant/message').length
    };
  };

  beforeAll(async () => {
    await bootstrap.mount({
      role: 'api',
      publicationId: 'pub-transient',
      ownerId: 'transient-owner',
      entries: [{ id: 'e-transient-persist', name: 'transient-memory-persistence' }],
      moduleResolver: fixtureResolver(
        new Map([
          [
            'transient-memory-persistence',
            createMemoryPersistencePlugin('transient-memory-persistence', backends, table)
          ]
        ])
      )
    });
    bootstrap.registerGovernedRoutes({
      routes: { governed: { name: 'transient refusal fixture route' } },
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

  it.each([
    ['rate-recovers', () => refusal(429), 'provider_rate_limited'],
    [
      'quota-recovers',
      () => new ProviderHttpError('provider_quota_exceeded', 429, '模型服务额度不足。'),
      'provider_quota_exceeded'
    ]
  ])(
    'clears the status on recovery inside one durable dispatch (%s)',
    async (key, fail, reason) => {
      const result = await runToSettlement(key, (attempt, request) => {
        if (attempt === 1) throw fail();
        request.onDelta?.({ text: 'ok' });
        return ANSWER;
      });
      expect(result.controlFailure).toBeUndefined();
      expect(result.attempts).toBe(2);
      expect(result.retryFrames).toEqual([
        { calls: 1, progress: { attempt: 1, maxRetries: 10, reason } },
        { calls: 2, progress: null }
      ]);
      expect(result.modelCalls).toHaveLength(1);
      expect(result.modelCalls[0]!.receipt?.outcome).toBe('succeeded');
      expect(result.turnEnd).toEqual({ kind: 'completed' });
      expect(result.replies).toBe(1);
      expect(result.modelCalls[0]?.receipt?.result).toMatchObject({
        contextStatistics: { version: 1, precision: 'estimate', method: 'utf8-json-bytes' }
      });
    }
  );

  it.each([
    [
      'provider-quota',
      () => new ProviderHttpError('provider_quota_exceeded', 429, '模型服务额度不足。'),
      'provider_quota_exceeded'
    ],
    ['provider-rate', () => refusal(429), 'provider_rate_limited'],
    [
      'connected-quota',
      () =>
        Object.assign(new Error('budget'), { code: 'connected_model_inference_budget_exhausted' }),
      'provider_quota_exceeded'
    ],
    [
      'local-quota',
      () => new QuotaExceededError('provider:example:cost', 86_400_000),
      'provider_quota_exceeded'
    ],
    [
      'local-rate',
      () => new QuotaExceededError('provider:example:tokens', 60_000),
      'provider_rate_limited'
    ]
  ])('shows all ten retries and the final reason for %s', async (key, fail, reason) => {
    const result = await runToSettlement(key, () => {
      throw fail();
    });
    expect(result.attempts).toBe(11);
    expect(result.retryFrames).toEqual([
      ...Array.from({ length: 10 }, (_, index) => ({
        calls: index + 1,
        progress: { attempt: index + 1, maxRetries: 10, reason }
      }))
    ]);
    expect(result.failureCode).toBe(reason);
    expect(result.failureRetryCount).toBe(10);
    expect(result.modelCalls).toHaveLength(1);
    expect(result.modelCalls[0]!.receipt?.outcome).toBe('failed');
  });

  it('retries the connected peer’s terminal refusal and retains the failure after exhaustion', async () => {
    const result = await runToSettlement('connected-unavailable', (_attempt, request) =>
      connectedUnavailable(request)
    );
    const reason = 'connected_model_unavailable';
    expect(result.attempts).toBe(11);
    expect(result.retryFrames).toEqual([
      ...Array.from({ length: 10 }, (_, index) => ({
        calls: index + 1,
        progress: { attempt: index + 1, maxRetries: 10, reason }
      }))
    ]);
    expect(result.failureCode).toBe(reason);
    expect(result.failureRetryCount).toBe(10);
    expect(result.modelCalls).toHaveLength(1);
    expect(result.modelCalls[0]!.receipt?.result).toMatchObject({
      finish: { kind: 'error', failure: { code: reason, retryCount: 10 } }
    });
    expect(result.replies).toBe(0);
  });

  it('preserves the model authority refusal at settlement without retrying it', async () => {
    const result = await runToSettlement('connected-authority-refusal', () => {
      throw new ModelAuthorityError('model_unavailable', 'connected_model_unavailable');
    });
    expect(result.attempts).toBe(1);
    expect(result.retryFrames).toEqual([]);
    expect(result.failureCode).toBe('model_unavailable');
    expect(result.failureRetryCount).toBeUndefined();
    expect(result.modelCalls[0]!.receipt?.result).toMatchObject({
      finish: { kind: 'error', failure: { code: 'model_unavailable' } }
    });
  });

  it('does not retry a quota error that already reports inference usage', async () => {
    const result = await runToSettlement('quota-after-inference', () => {
      throw new ProviderHttpError('provider_quota_exceeded', 429, '模型服务额度不足。', {
        promptTokens: 1,
        completionTokens: 0,
        totalTokens: 1
      });
    });
    expect(result.attempts).toBe(1);
    expect(result.retryFrames).toEqual([]);
    expect(result.modelCalls[0]!.receipt?.outcome).toBe('failed');
  });

  it('preserves the public summary, usage and failure code of a billed interruption', async () => {
    const usage = { promptTokens: 7, completionTokens: 5, totalTokens: 12 };
    const result = await runToSettlement('billed-interruption', (_attempt, request) => {
      request.onDelta?.({ reasoning: 'Provider continuity' });
      request.onDelta?.({ reasoningSummary: '先核对条件。' });
      throw new ProviderHttpError(
        'provider_stream_interrupted',
        502,
        'Model stream interrupted',
        usage
      );
    });

    expect(result.attempts).toBe(1);
    expect(result.retryFrames).toEqual([]);
    expect(result.failureCode).toBe('provider_stream_interrupted');
    expect(result.modelCalls[0]!.receipt).toMatchObject({
      outcome: 'failed',
      usage,
      result: {
        finish: { kind: 'error', failure: { code: 'provider_stream_interrupted', status: 502 } }
      },
      blocks: [
        { type: 'reasoning', text: 'Provider continuity' },
        { type: 'reasoning', text: '先核对条件。', publicSummary: true }
      ]
    });
    expect(result.modelCalls[0]!.receipt?.blocks?.[0]).not.toHaveProperty('publicSummary');
  });

  it('ends the turn with the provider failure once the provider keeps refusing', async () => {
    const result = await runToSettlement('exhausted', (attempt) =>
      Promise.reject(refusal(attempt <= 2 ? 429 : 503))
    );
    expect(result.controlFailure).toContain('HTTP 503');
    expect(result.attempts).toBe(11);
    expect(result.retryFrames).toEqual([
      ...Array.from({ length: 10 }, (_, index) => ({
        calls: index + 1,
        progress: {
          attempt: index + 1,
          maxRetries: 10,
          reason: index < 2 ? 'provider_rate_limited' : 'provider_service_unavailable'
        }
      }))
    ]);
    expect(result.modelCalls).toHaveLength(1);
    expect(result.modelCalls[0]!.receipt?.outcome).toBe('failed');
    expect(result.turnEnd).toMatchObject({ kind: 'error', error: { retryCount: 10 } });
    expect(result.failureCode).toBe('provider_service_unavailable');
    expect(result.failureRetryCount).toBe(10);
    expect(result.modelCalls[0]!.receipt?.result).toMatchObject({
      finish: { kind: 'error', failure: { retryCount: 10, status: 503 } }
    });
    expect(result.replies).toBe(0);
  });
});
