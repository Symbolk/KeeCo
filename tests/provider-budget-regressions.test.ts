import { deferred } from './helpers/resource-deferred.js';
import { it, expect, vi } from 'vitest';
import { QuotaGuard, createInMemoryRateWindows, MemoryBudgetReservations } from '@keeco/quota';
import { createTpmAccountingClient } from '@keeco/execution-plane';
import type { AuthorizedModelBinding } from '@keeco/model-gateway';
import { newEntityId } from '@keeco/ids';
import { validateModelDispatch, type ModelClient } from '@keeco/agent-protocol';
import { createServer } from 'node:http';
import { postProvider } from '@keeco/model-adapters/providers/http';
const binding = (spend = false) =>
  ({
    provider: {
      id: newEntityId(),
      tenantId: newEntityId(),
      providerKey: 'openai',
      tpmLimit: spend ? null : 100,
      spendLimitMicros: spend ? 100 : null
    },
    model: {
      tenantId: newEntityId(),
      contextLength: 40,
      maxOutputTokens: 20,
      pricing: { currency: 'USD', inputPer1k: '0.001', outputPer1k: '0.001' }
    },
    route: { protocol: 'openai.chat' }
  }) as unknown as AuthorizedModelBinding;

it('admits more than 32 concurrent model calls even when the retired scheduler is full', async () => {
  const scheduler = {
    enqueue: vi.fn(async () => false),
    claim: vi.fn(async () => false),
    release: vi.fn(async () => {})
  };
  const quota = new QuotaGuard({ ...createInMemoryRateWindows(), scheduler });
  const configured = binding();
  const target = { ...configured, provider: { ...configured.provider, tpmLimit: null } };
  const gate = deferred<void>();
  let active = 0;
  const client = createTpmAccountingClient(
    {
      id: 'concurrent-upstream',
      generate: async (request) => {
        await request.beforeInferenceDispatch?.(request);
        active++;
        await gate.promise;
        return {
          content: 'ok',
          toolCalls: [],
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
        };
      }
    },
    quota,
    target
  );
  const calls = Array.from({ length: 33 }, () => client.generate({ transcript: [], tools: [] }));
  const completed = Promise.allSettled(calls);
  try {
    await vi.waitFor(() => expect(active).toBe(33));
    expect(scheduler.enqueue).not.toHaveBeenCalled();
  } finally {
    gate.resolve();
  }
  expect((await completed).every((result) => result.status === 'fulfilled')).toBe(true);
});

it('charges only inference HTTP dispatches, after authorization, and refuses before the wire', async () => {
  let wires = 0,
    authorizations = 0,
    reservations = 0,
    deny = false;
  const server = createServer((_req, res) => {
    wires++;
    res.setHeader('content-type', 'application/json');
    res.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test address');
    const input = {
      url: `http://127.0.0.1:${address.port}/count-or-infer`,
      headers: {},
      body: {},
      timeoutMs: 1000,
      maxResponseBytes: 1024,
      request: {
        transcript: [],
        tools: [],
        beforeDispatch: async () => {
          authorizations++;
        },
        beforeInferenceDispatch: async () => {
          reservations++;
          if (deny) throw new Error('budget denied');
        }
      }
    };
    await postProvider(input);
    expect(reservations).toBe(0);
    await postProvider({ ...input, inference: true });
    expect(reservations).toBe(1);
    deny = true;
    await expect(postProvider({ ...input, inference: true })).rejects.toThrow('budget denied');
    // The successful inference rechecks authority after reserving budget.
    expect(authorizations).toBe(4);
    expect(reservations).toBe(2);
    expect(wires).toBe(2);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
it.each([false, true])(
  'refuses concurrent provider dispatch before network, with spend=%s',
  async (spend) => {
    const quota = new QuotaGuard(createInMemoryRateWindows()),
      target = binding(spend),
      gate = deferred<void>();
    let wires = 0;
    const inner: ModelClient = {
      id: 'fake-wire',
      generate: async (request) => {
        await validateModelDispatch(request);
        await request.beforeInferenceDispatch?.(request);
        wires++;
        await gate.promise;
        expect(request.callBudget?.maxOutputTokens).toBe(20);
        return {
          content: 'ok',
          toolCalls: [],
          usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 }
        };
      }
    };
    const client = createTpmAccountingClient(inner, quota, target);
    const first = client.generate({ transcript: [], tools: [] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(client.generate({ transcript: [], tools: [] })).rejects.toThrow();
    expect(wires).toBe(1);
    gate.resolve();
    await first;
    await client.generate({ transcript: [], tools: [] });
    expect(wires).toBe(2);
  }
);
it('counts HTTP recovery attempts separately and keeps unknown usage charged', async () => {
  const quota = new QuotaGuard(createInMemoryRateWindows());
  let wires = 0;
  const client = createTpmAccountingClient(
    {
      id: 'recovery',
      generate: async (request) => {
        await validateModelDispatch(request);
        await request.beforeInferenceDispatch?.(request);
        wires++;
        await validateModelDispatch(request);
        await request.beforeInferenceDispatch?.(request);
        wires++;
        return { content: 'unreachable', toolCalls: [] };
      }
    },
    quota,
    binding()
  );
  await expect(client.generate({ transcript: [], tools: [] })).rejects.toThrow();
  expect(wires).toBe(1);
  await expect(client.generate({ transcript: [], tools: [] })).rejects.toThrow();
  expect(wires).toBe(1);
});
it('does not free a crashed unconfirmed hold merely because its window elapsed', async () => {
  let now = 0;
  const store = new MemoryBudgetReservations(() => now),
    tenantId = newEntityId(),
    bucket = 'p';
  const request = { id: newEntityId(), tenantId, bucket, limit: 100, amount: 100, windowMs: 60000 };
  await store.reserve(request);
  now = 24 * 3600000;
  expect(await store.reserve({ ...request, id: newEntityId() })).toBe(false);
  await store.settle(request.id, null);
  now += 60001;
  expect(await store.reserve({ ...request, id: newEntityId() })).toBe(false);
  await store.confirmEnded(request.id);
  now += 60001;
  expect(await store.reserve({ ...request, id: newEntityId() })).toBe(true);
});
