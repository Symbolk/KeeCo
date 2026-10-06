import { afterEach, expect, it, vi } from 'vitest';
import { combineSignals } from '../packages/agent-runtime/src/execution/providers/http.js';
import { completeProviderTurn } from '../packages/agent-runtime/src/execution/providers/complete.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('content cannot rearm the absolute stream deadline', async () => {
  vi.useFakeTimers();
  const deadline = combineSignals(100, undefined, 250);
  await vi.advanceTimersByTimeAsync(90);
  deadline.touch();
  await vi.advanceTimersByTimeAsync(90);
  deadline.touch();
  await vi.advanceTimersByTimeAsync(70);
  expect(deadline.signal.aborted).toBe(true);
  expect(deadline.signal.reason.name).toBe('TimeoutError');
  deadline.clear();
});

it('ping, comments and malformed frames do not extend the content deadline', async () => {
  vi.useFakeTimers();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
    }
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, options: RequestInit) => {
      options.signal?.addEventListener('abort', () => stream.error(options.signal!.reason));
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    })
  );
  const result = completeProviderTurn({
    protocol: 'openai.chat',
    url: 'https://provider.invalid',
    headers: {},
    body: {},
    options: { timeoutMs: 100, maxResponseBytes: 10000 } as Parameters<
      typeof completeProviderTurn
    >[0]['options'],
    request: { transcript: [], tools: [], stream: true },
    parseJson: () => {
      throw new Error('unexpected JSON');
    },
    consumeSse: async (frames) => {
      for await (const _frame of frames) {
        /* no content parsed */
      }
      throw new Error('unexpected end');
    }
  });
  const rejected = expect(result).rejects.toMatchObject({ code: 'provider_timeout' });
  await vi.advanceTimersByTimeAsync(60);
  stream.enqueue(
    new TextEncoder().encode(': ping\n\nevent: ping\ndata: {"type":"ping"}\n\ndata: broken\n\n')
  );
  await vi.advanceTimersByTimeAsync(45);
  await rejected;
});
