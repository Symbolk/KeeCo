import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { OpenAIChatModelAdapter } from '@keeco/agent-runtime';
import { codingStreamRelay } from '../scripts/acceptance/connected-coding-stream.js';
import { readDeviceModelResponse } from '../apps/api/src/device-model-stream.js';

it.each([false, true])(
  'keeps actual generation progress across the enterprise relay: %s',
  async (live) => {
    const work = new Set<Promise<void>>();
    const server = createServer((req, res) => {
      req.resume();
      const task = (async () => {
        const relay = codingStreamRelay((chunk) => {
          if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream' });
          if (!res.destroyed) res.write(chunk);
        });
        const frames = new ReadableStream<Uint8Array>({
          async start(controller) {
            const encode = (value: unknown) =>
              new TextEncoder().encode(JSON.stringify(value) + '\n');
            for (let i = 0; i < 10; i++) {
              controller.enqueue(encode({ type: 'delta', delta: { reasoning: '.' } }));
              await delay(40);
            }
            controller.enqueue(encode({ type: 'delta', delta: { text: '完成' } }));
            controller.enqueue(
              encode({ type: 'result', data: { content: '完成', toolCalls: [] } })
            );
            controller.close();
          }
        });
        const result = await readDeviceModelResponse(
          new Response(frames, {
            headers: { 'content-type': 'application/x-ndjson' }
          }),
          {
            signal: new AbortController().signal,
            assertCurrent: async () => {},
            onProgress: () => {},
            ...(live ? { onDelta: relay.delta } : {})
          }
        );
        if (!res.destroyed) {
          relay.finish(result as { content: string; toolCalls: [] });
          res.end();
        }
      })();
      work.add(task);
      void task.finally(() => work.delete(task));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('test_server_address');
    try {
      const client = new OpenAIChatModelAdapter({
        baseUrl: `http://127.0.0.1:${address.port}`,
        model: 'fixture',
        apiKey: 'fixture',
        timeoutMs: 150
      });
      const result = client.generate({
        transcript: [{ role: 'user', content: 'test' }],
        tools: [],
        stream: true
      });
      if (live) expect(await result).toMatchObject({ content: '完成', reasoning: '.'.repeat(10) });
      else await expect(result).rejects.toMatchObject({ code: 'provider_timeout' });
    } finally {
      await Promise.all(work);
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  }
);

it('reconciles partial Unicode text and fragmented tool arguments without duplication', () => {
  const chunks: string[] = [];
  const relay = codingStreamRelay((chunk) => chunks.push(chunk));
  relay.delta({ text: '修' });
  relay.delta({ toolCall: { index: 2, id: 'call', name: 'edit', arguments: '{"path":' } });
  relay.delta({ toolCall: { index: 2, id: '', name: '', arguments: '"源.mjs"' } });
  relay.finish(
    { content: '修复', toolCalls: [{ id: 'call', name: 'edit', arguments: '{"path":"源.mjs"}' }] },
    { total_tokens: 12 }
  );
  const frames = chunks
    .join('')
    .split('\n\n')
    .filter((line) => line.startsWith('data: {'))
    .map((line) => JSON.parse(line.slice(6)));
  expect(frames.map((frame) => frame.choices[0].delta.content ?? '').join('')).toBe('修复');
  expect(
    frames
      .flatMap((frame) => frame.choices[0].delta.tool_calls ?? [])
      .map((call) => call.function.arguments ?? '')
      .join('')
  ).toBe('{"path":"源.mjs"}');
  expect(frames.at(-1)).toMatchObject({ usage: { total_tokens: 12 } });
  expect(chunks.join('').match(/\[DONE\]/g)).toHaveLength(1);
});

it('preserves final-only and partial reasoning without merging it into public text', () => {
  for (const prefix of ['', 'first']) {
    const chunks: string[] = [];
    const relay = codingStreamRelay((chunk) => chunks.push(chunk));
    if (prefix) relay.delta({ reasoning: prefix });
    relay.finish({ content: 'visible', reasoning: 'first\nsecond😀', toolCalls: [] });
    const deltas = chunks
      .filter((chunk) => chunk.startsWith('data: {'))
      .map((chunk) => JSON.parse(chunk.split('\n')[0]!.slice(6)).choices[0].delta);
    expect(deltas.map((delta) => delta.reasoning_content ?? '').join('')).toBe('first\nsecond😀');
    expect(deltas.map((delta) => delta.content ?? '').join('')).toBe('visible');
  }
  const chunks: string[] = [];
  const relay = codingStreamRelay((chunk) => chunks.push(chunk));
  relay.delta({ reasoning: 'original' });
  expect(() => relay.finish({ content: 'visible', reasoning: 'changed', toolCalls: [] })).toThrow(
    'mismatch'
  );
  expect(chunks.join('')).not.toContain('[DONE]');
});

it.each(['reset', 'text', 'tool', 'missing'] as const)(
  'rejects %s inconsistencies without a successful ending',
  (kind) => {
    const chunks: string[] = [];
    const relay = codingStreamRelay((chunk) => chunks.push(chunk));
    const call = { index: 0, id: 'call', name: 'edit', arguments: '{}' };
    if (kind === 'text' || kind === 'reset') relay.delta({ text: 'first' });
    else relay.delta({ toolCall: call });
    expect(() => {
      if (kind === 'reset') relay.delta({ reset: true });
      else
        relay.finish({
          content: 'other',
          toolCalls: kind === 'tool' ? [{ ...call, id: 'different' }] : []
        });
    }).toThrow(/acceptance_stream_/);
    expect(chunks.join('')).not.toContain('[DONE]');
  }
);

it('supports a final-only server and an initial reset before generation', () => {
  const chunks: string[] = [];
  const relay = codingStreamRelay((chunk) => chunks.push(chunk));
  relay.delta({ reset: true });
  relay.finish({ content: 'complete', toolCalls: [] });
  expect(chunks.join('')).toContain('complete');
  expect(chunks.join('')).toContain('[DONE]');
});
