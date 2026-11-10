import { GovernedLlmAdapter } from '@keeco/execution-plane';
import { createUserMessage } from '@keeco/harness/runtime/types';
import { measureModelInputSize } from '@keeco/agent-runtime';
import { afterEach, expect, it, vi } from 'vitest';
import { createTracedModelClient, type GatewayTraceRecord } from '@keeco/model-gateway';
import { MonthlyBudgetError } from '@keeco/usage';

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

it('records a returned partial response as truncated rather than completed successfully', async () => {
  const records: GatewayTraceRecord[] = [];
  const client = createTracedModelClient(
    {
      id: 'partial',
      generate: async () => ({
        content: 'prefix',
        termination: 'max-tokens',
        toolCalls: [],
        usage: { promptTokens: 10, completionTokens: 256000, totalTokens: 256010 }
      })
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
  await expect(client.generate({ transcript: [], tools: [] })).resolves.toMatchObject({
    termination: 'max-tokens'
  });
  expect(records.map((record) => record.status)).toEqual(['started', 'truncated']);
});

it('keeps monthly budget refusal status and code in non-native traces', async () => {
  const records: GatewayTraceRecord[] = [];
  const client = createTracedModelClient(
    {
      id: 'synthetic',
      generate: async () => {
        throw new MonthlyBudgetError('monthly_quota_exceeded');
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
  await expect(client.generate({ transcript: [], tools: [] })).rejects.toMatchObject({
    code: 'monthly_quota_exceeded'
  });
  expect(records.at(-1)).toMatchObject({
    status: 'refused',
    statusCode: 402,
    errorReason: 'monthly_quota_exceeded'
  });
});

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

it('persists input size before inference and on failure, excluding private prompt text', async () => {
  const records: GatewayTraceRecord[] = [];
  const input = {
    transcript: [
      { role: 'user' as const, content: '私有正文😀' },
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [{ id: 'call', name: 'read', arguments: '{"id":"private"}' }]
      },
      { role: 'tool' as const, toolCallId: 'call', toolName: 'read', content: '原始证据' }
    ],
    tools: [{ id: 'read', description: '读取', inputSchema: { type: 'object' } }],
    instructions: ['可信指令']
  };
  const client = createTracedModelClient(
    {
      id: 'fixture',
      generate: async () => {
        throw new Error('failed');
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
  await expect(client.generate(input)).rejects.toThrow('failed');
  expect(records.map((record) => record.status)).toEqual(['started', 'failed']);
  for (const record of records) {
    expect(record.requestSummary.inputSize).toEqual(measureModelInputSize(input));
    expect(JSON.stringify(record.requestSummary)).not.toContain('私有正文');
    expect(JSON.stringify(record.requestSummary)).not.toContain('原始证据');
    expect(JSON.stringify(record.requestSummary)).not.toContain('可信指令');
  }
});

it('measures the native Harness request after mapping into the governed model port', async () => {
  const records: GatewayTraceRecord[] = [];
  const request = {
    transcript: [{ role: 'user' as const, content: '本轮问题😀' }],
    tools: [],
    instructions: ['系统指令']
  };
  const client = createTracedModelClient(
    {
      id: 'fixture',
      generate: async (received) => {
        expect(received.transcript).toEqual(request.transcript);
        expect(received.instructions).toEqual(request.instructions);
        return { content: 'answer', toolCalls: [] };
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
  const adapter = new GovernedLlmAdapter({ route: { name: 'fixture' } }, () => client);
  const chunks = [];
  for await (const chunk of adapter.stream({
    provider: 'route',
    model: 'model',
    system: request.instructions[0]!,
    messages: [
      createUserMessage({
        content: [{ type: 'text', text: '本轮问题😀' }],
        source: { kind: 'user' }
      })
    ]
  }))
    chunks.push(chunk);
  expect(chunks.length).toBeGreaterThan(0);
  expect(records).toHaveLength(2);
  expect(records[1]!.requestSummary.inputSize).toEqual(measureModelInputSize(request));
});
