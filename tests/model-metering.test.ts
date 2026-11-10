import { describe, expect, it } from 'vitest';
import { ProviderHttpError } from '@keeco/agent-runtime';
import type { ModelClient } from '@keeco/agent-runtime';
import { createMeteredModelClient } from '@keeco/model-gateway';
import { InMemoryUsageStore, UsageMeter } from '@keeco/usage';

/**
 * P09 metering wrapper: every settled call lands exactly one usage event;
 * cancelled/truncated calls keep the tokens they burned; the model result or
 * error passes through unchanged; metering write failures are reported, not
 * silently dropped.
 */

const CTX = {
  tenantId: 't1',
  subjectUserId: 'user-1',
  requestId: 'run_1:call_1',
  modelId: 'model-a',
  protocol: 'openai.chat'
} as const;

const REQUEST = { transcript: [], tools: [] };

function scriptedClient(
  behavior:
    | {
        kind: 'ok';
        usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
      }
    | { kind: 'throw'; error: unknown }
): ModelClient & { calls: number } {
  let calls = 0;
  return {
    id: 'scripted',
    get calls() {
      return calls;
    },
    async generate() {
      calls += 1;
      if (behavior.kind === 'throw') throw behavior.error;
      return {
        content: 'answer',
        toolCalls: [],
        ...(behavior.usage ? { usage: behavior.usage } : {})
      };
    }
  };
}

function metered(inner: ModelClient, store: InMemoryUsageStore, requestId: string = CTX.requestId) {
  const meter = new UsageMeter(store, {
    pricingFor: async () => ({ currency: 'USD', inputPer1k: '0.002', outputPer1k: '0.01' })
  });
  return createMeteredModelClient(inner, meter, { ...CTX, requestId });
}

describe('metered model client', () => {
  it('meters each continued segment once while retaining confirmed truncation status', async () => {
    const store = new InMemoryUsageStore();
    for (const index of [0, 1]) {
      const client = metered(
        {
          id: 'continued',
          generate: async () => ({
            content: index === 0 ? 'prefix ' : 'tail',
            toolCalls: [],
            ...(index === 0 ? { termination: 'max-tokens' as const } : {}),
            usage: { promptTokens: 10, completionTokens: 256000, totalTokens: 256010 }
          })
        },
        store,
        `segment-${index}`
      );
      await client.generate(REQUEST);
    }
    const rows = await store.list('t1');
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.status).sort()).toEqual(['succeeded', 'truncated']);
    expect(rows.reduce((sum, row) => sum + row.usage.completionTokens, 0)).toBe(512000);
  });
  it('records a succeeded call with usage and exact cost', async () => {
    const store = new InMemoryUsageStore();
    const inner = scriptedClient({
      kind: 'ok',
      usage: { promptTokens: 1000, completionTokens: 500, totalTokens: 1500 }
    });
    const client = metered(inner, store);
    const response = await client.generate(REQUEST);
    expect(response.content).toBe('answer');
    const rows = await store.list('t1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      requestId: CTX.requestId,
      status: 'succeeded',
      errorCode: null,
      currency: 'USD'
    });
    expect(rows[0]!.usage).toEqual({
      promptTokens: 1000,
      completionTokens: 500,
      totalTokens: 1500
    });
    expect(rows[0]!.costMicros).toBe(7000n); // 0.002 + 0.005
  });

  it('bills a cancelled call for the tokens it already burned — never zero', async () => {
    const store = new InMemoryUsageStore();
    const burned = { promptTokens: 800, completionTokens: 40, totalTokens: 840 };
    const inner = scriptedClient({
      kind: 'throw',
      error: new ProviderHttpError('provider_cancelled', 0, 'cancelled by caller', burned)
    });
    const client = metered(inner, store);
    await expect(client.generate(REQUEST)).rejects.toThrow('cancelled by caller');
    const rows = await store.list('t1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'cancelled', errorCode: 'provider_cancelled' });
    expect(rows[0]!.usage.promptTokens).toBe(800);
    expect(rows[0]!.costMicros).toBe(2000n); // 800*0.002/1k + 40*0.01/1k = 0.0016+0.0004
  });

  it('maps truncation and refusal to their own statuses with usage kept', async () => {
    const store = new InMemoryUsageStore();
    const usage = { promptTokens: 10, completionTokens: 900, totalTokens: 910 };
    const truncated = metered(
      scriptedClient({
        kind: 'throw',
        error: new ProviderHttpError('provider_truncated', 0, 'length', usage)
      }),
      store,
      'req-truncated'
    );
    await expect(truncated.generate(REQUEST)).rejects.toThrow('length');
    const refused = metered(
      scriptedClient({
        kind: 'throw',
        error: new ProviderHttpError('provider_refused', 0, 'refused', usage)
      }),
      store,
      'req-refused'
    );
    await expect(refused.generate(REQUEST)).rejects.toThrow('refused');
    const rows = await store.list('t1');
    expect(rows.map((r) => r.status).sort()).toEqual(['refused', 'truncated']);
    expect(rows.every((r) => r.usage.completionTokens === 900)).toBe(true);
  });

  it('records generic failures as unknown usage and the original error propagates', async () => {
    const store = new InMemoryUsageStore();
    const client = metered(scriptedClient({ kind: 'throw', error: new Error('boom') }), store);
    await expect(client.generate(REQUEST)).rejects.toThrow('boom');
    const rows = await store.list('t1');
    expect(rows[0]).toMatchObject({ status: 'failed', errorCode: 'usage_unavailable' });
    expect(rows[0]!.usage.totalTokens).toBe(0);
    expect(rows[0]!.costMicros).toBeNull();
  });

  it('redelivered metering for the same request bills once', async () => {
    const store = new InMemoryUsageStore();
    const inner = scriptedClient({ kind: 'ok' });
    const client = metered(inner, store);
    await client.generate(REQUEST);
    await client.generate(REQUEST); // retry path re-metering the same requestId
    expect(await store.list('t1')).toHaveLength(1);
    expect((await store.totals('t1')).requests).toBe(1);
  });

  it('a metering write failure is reported and never breaks the model call', async () => {
    const failing = {
      record: async () => {
        throw new Error('db down');
      }
    };
    const errors: string[] = [];
    const meter = new UsageMeter(failing as never);
    const inner = scriptedClient({ kind: 'ok' });
    const client = createMeteredModelClient(inner, meter, CTX, {
      onError: (message) => errors.push(message)
    });
    const response = await client.generate(REQUEST);
    expect(response.content).toBe('answer');
    expect(errors).toHaveLength(1);
    expect(errors[0]).not.toContain('db down'); // sanitized category, not internals
  });
});
