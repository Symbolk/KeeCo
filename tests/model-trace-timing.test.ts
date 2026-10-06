import { afterEach, expect, it, vi } from 'vitest';
import { createTracedModelClient, type GatewayTraceRecord } from '@keeco/model-gateway';

const context = {
  tenantId: 'tenant',
  userId: 'user',
  requestId: 'request',
  modelCatalogId: 'model',
  modelId: 'test/model',
  upstreamModel: 'model',
  providerId: 'provider',
  providerName: 'test',
  protocol: 'openai.chat'
};
afterEach(() => vi.useRealTimers());

it('overlaps trace persistence with inference while preserving trace write order and honest timings', async () => {
  vi.useFakeTimers();
  const base = Date.parse('2026-10-06T00:00:00Z');
  vi.setSystemTime(base);
  const records: GatewayTraceRecord[] = [];
  const client = createTracedModelClient(
    {
      id: 'fixture',
      generate: async (request) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        request.onDelta?.({ reasoning: 'private content' });
        await new Promise((resolve) => setTimeout(resolve, 60));
        request.onDelta?.({ text: 'answer' });
        await new Promise((resolve) => setTimeout(resolve, 20));
        request.onDelta?.({ toolCall: { index: 0, name: 'read' } });
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { content: 'answer', toolCalls: [] };
      }
    },
    context,
    {
      sink: {
        write: async (record) => {
          if (record.status === 'started')
            await new Promise((resolve) => setTimeout(resolve, 1000));
          records.push(record);
        }
      }
    }
  );
  const deltas: unknown[] = [];
  const generation = client.generate({
    transcript: [],
    tools: [],
    stream: true,
    onDelta: (delta) => deltas.push(delta)
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(deltas).toHaveLength(3);
  expect(records).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(900);
  await generation;
  expect(records.map((record) => record.status)).toEqual(['started', 'succeeded']);
  const final = records[1]!;
  expect(final.latencyMs).toBe(1000);
  expect(final.firstChunkLatencyMs).toBe(10);
  expect(final.responseSummary.timing).toEqual({
    traceStartWriteMs: 1000,
    firstReasoningLatencyMs: 10,
    firstTextLatencyMs: 70,
    firstToolCallLatencyMs: 90
  });
  const provider = final.spans.find((span) => span.name === 'provider')!;
  expect(provider.startedAt).toBe(new Date(base).toISOString());
  expect(provider.endedAt).toBe(new Date(base + 100).toISOString());
  expect(provider.durationMs).toBe(100);
  expect(Date.parse(provider.endedAt!) - Date.parse(provider.startedAt)).toBe(provider.durationMs);
  expect(JSON.stringify(records)).not.toContain('private content');
});

it('reports absent output types as unknown rather than instantaneous output', async () => {
  const records: GatewayTraceRecord[] = [];
  const client = createTracedModelClient(
    {
      id: 'fixture',
      generate: async () => {
        throw new Error('fixture failure');
      }
    },
    context,
    {
      sink: {
        write: async (record) => {
          records.push(record);
        }
      }
    }
  );
  await expect(
    client.generate({ transcript: [], tools: [], stream: true, onDelta: () => {} })
  ).rejects.toThrow('fixture failure');
  expect(records[1]!.responseSummary.timing).toMatchObject({
    firstReasoningLatencyMs: null,
    firstTextLatencyMs: null,
    firstToolCallLatencyMs: null
  });
});
