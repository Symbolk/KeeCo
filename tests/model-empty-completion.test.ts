import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GeminiGenerateContentModelAdapter,
  OpenAIChatModelAdapter,
  ProviderHttpError,
  generateWithEmptyCompletionRetry as generateWithRetry,
  withEmptyCompletionRetry,
  type ModelGenerateRequest,
  type ModelStreamDelta
} from '@keeco/agent-runtime';

const generateWithEmptyCompletionRetry = (
  generate: Parameters<typeof generateWithRetry>[0],
  request: ModelGenerateRequest
) => generateWithRetry(generate, request, async () => {});

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

async function sse(frames: string[]): Promise<string> {
  const server = createServer((_request, response: ServerResponse) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(frames.map((frame) => `data: ${frame}\n\n`).join(''));
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const request = (extra: Partial<ModelGenerateRequest> = {}): ModelGenerateRequest => ({
  transcript: [{ role: 'user', content: 'hi' }],
  tools: [],
  stream: true,
  ...extra
});

const reasoningFrame = (text: string) =>
  JSON.stringify({ choices: [{ delta: { reasoning_content: text } }] });

describe('permanent provider authorization failures', () => {
  it.each([401, 502])(
    'does not retry structured authentication denial over HTTP %i',
    async (status) => {
      let calls = 0;
      const server = createServer((_req, res) => {
        calls++;
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: { code: 'provider_authentication_failed', message: 'private upstream detail' }
          })
        );
      });
      servers.push(server);
      await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
      const adapter = new OpenAIChatModelAdapter({
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        model: 'm',
        apiKey: 'isolated'
      });
      await expect(
        generateWithEmptyCompletionRetry((next) => adapter.generate(next), request())
      ).rejects.toMatchObject({
        code: 'provider_authentication_failed',
        message: '模型认证失败，请检查模型连接凭据。'
      });
      expect(calls).toBe(1);
    }
  );
});

describe('empty completion classification', () => {
  it('rejects partial text and a complete-looking tool when the stream has no terminal marker', async () => {
    for (const delta of [
      { content: '尚未完成的答案' },
      { tool_calls: [{ index: 0, id: 'call', function: { name: 'write', arguments: '{}' } }] }
    ]) {
      const baseUrl = await sse([JSON.stringify({ choices: [{ delta, finish_reason: null }] })]);
      await expect(
        new OpenAIChatModelAdapter({ baseUrl, model: 'm', apiKey: 'isolated' }).generate(request())
      ).rejects.toMatchObject({ code: 'provider_stream_interrupted' });
    }
  });

  it('keeps tool identities when argument continuation chunks carry empty ids or names', async () => {
    const chunk = (tool_calls: unknown[], finish_reason: string | null = null) =>
      JSON.stringify({ choices: [{ delta: { tool_calls }, finish_reason }] });
    const baseUrl = await sse([
      chunk([
        { index: 0, id: 'call-office', function: { name: 'session_office', arguments: '{"op":' } },
        { index: 1, id: 'call-read', function: { name: 'read', arguments: '{"id":' } }
      ]),
      chunk(
        [
          { index: 1, id: '', function: { name: '', arguments: '"b"}' } },
          { index: 0, id: '', function: { arguments: '"inspect"}' } }
        ],
        'tool_calls'
      ),
      '[DONE]'
    ]);
    const generate = vi.fn((next: ModelGenerateRequest) =>
      new OpenAIChatModelAdapter({ baseUrl, model: 'm', apiKey: 'k' }).generate(next)
    );
    const turn = await generateWithEmptyCompletionRetry(
      generate,
      request({ onDelta: () => undefined })
    );
    expect(generate).toHaveBeenCalledTimes(1);
    expect(turn.toolCalls).toEqual([
      { id: 'call-office', name: 'session_office', arguments: '{"op":"inspect"}' },
      { id: 'call-read', name: 'read', arguments: '{"id":"b"}' }
    ]);
    expect(turn).toMatchObject({ finishReason: 'tool_calls' });
  });

  it('names a finished, reasoning-only OpenAI stream an empty completion and keeps its usage', async () => {
    const baseUrl = await sse([
      reasoningFrame('材料已足够。'),
      JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
      JSON.stringify({
        choices: [],
        usage: { prompt_tokens: 10, completion_tokens: 40, total_tokens: 50 }
      }),
      '[DONE]'
    ]);
    const error = await new OpenAIChatModelAdapter({ baseUrl, model: 'm', apiKey: 'k' })
      .generate(request())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect(error).toMatchObject({
      code: 'provider_empty_completion',
      usage: { promptTokens: 10, completionTokens: 40, totalTokens: 50 }
    });
  });

  it('names a stream cut before its finish reason and [DONE] an interruption', async () => {
    const baseUrl = await sse([reasoningFrame('先想一想')]);
    await expect(
      new OpenAIChatModelAdapter({ baseUrl, model: 'm', apiKey: 'k' }).generate(request())
    ).rejects.toMatchObject({ code: 'provider_stream_interrupted' });
  });

  it('skips a Gemini frame that carries only the finish reason', async () => {
    const baseUrl = await sse([
      JSON.stringify({ candidates: [{ content: { parts: [{ text: '你好' }] } }] }),
      JSON.stringify({
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 }
      })
    ]);
    const turn = await new GeminiGenerateContentModelAdapter({
      baseUrl,
      model: 'g',
      apiKey: 'k'
    }).generate(request());
    expect(turn.content).toBe('你好');
  });
});

const empty = (usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 }) =>
  new ProviderHttpError(
    'provider_empty_completion',
    200,
    'model provider finished without an answer or tool call',
    usage
  );

describe('empty completion retry', () => {
  it('retries reasoning-only attempts and resets failed previews', async () => {
    const deltas: ModelStreamDelta[] = [];
    let attempt = 0;
    const generate = vi.fn(async (next: ModelGenerateRequest) => {
      attempt += 1;
      next.onDelta?.({ reasoning: `想法${attempt}` });
      if (attempt < 3) throw empty();
      next.onDelta?.({ text: '结论' });
      return {
        content: '结论',
        reasoning: `想法${attempt}`,
        toolCalls: [],
        usage: { promptTokens: 10, completionTokens: 8, totalTokens: 18 }
      };
    });
    const response = await generateWithEmptyCompletionRetry(
      generate,
      request({ onDelta: (delta) => deltas.push(delta) })
    );
    expect(generate).toHaveBeenCalledTimes(3);
    const streamed = deltas.reduce(
      (text, delta) => (delta.reset ? '' : text + (delta.reasoning ?? '')),
      ''
    );
    expect(response.reasoning).toBe(streamed);
    expect(response.reasoning).toBe('想法3');
    expect(response.content).toBe('结论');
    expect(response.usage).toEqual({ promptTokens: 30, completionTokens: 18, totalTokens: 48 });
  });

  it('stops persistent empty responses within three unchanged attempts', async () => {
    const original = request();
    const generate = vi.fn(async (next: ModelGenerateRequest) => {
      expect(next.transcript).toEqual(original.transcript);
      throw empty();
    });
    await expect(generateWithEmptyCompletionRetry(generate, original)).rejects.toMatchObject({
      code: 'provider_empty_completion',
      usage: { totalTokens: 45 }
    });
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it('resets partial text and withholds incomplete tools when retrying', async () => {
    for (const delta of [{ text: '半句' }, { toolCall: { index: 0, name: 'search' } }]) {
      const deltas: ModelStreamDelta[] = [];
      const generate = vi
        .fn()
        .mockImplementationOnce(async (next: ModelGenerateRequest) => {
          next.onDelta?.(delta);
          throw new ProviderHttpError('provider_stream_interrupted', 200, 'cut');
        })
        .mockResolvedValueOnce({ content: '完整答案', toolCalls: [] });
      const result = await generateWithEmptyCompletionRetry(
        generate,
        request({ onDelta: (d) => deltas.push(d) })
      );
      expect(result.content).toBe('完整答案');
      expect(generate).toHaveBeenCalledTimes(2);
      expect(deltas).toEqual('text' in delta ? [delta, { reset: true }] : []);
    }
  });

  it('leaves other failures and cancelled calls alone', async () => {
    const refused = vi.fn(async () => {
      throw new ProviderHttpError('provider_refused', 200, 'refused');
    });
    await expect(generateWithEmptyCompletionRetry(refused, request())).rejects.toMatchObject({
      code: 'provider_refused'
    });
    expect(refused).toHaveBeenCalledTimes(1);

    const controller = new AbortController();
    const cancelled = vi.fn(async () => {
      controller.abort();
      throw empty();
    });
    await expect(
      generateWithEmptyCompletionRetry(cancelled, request({ signal: controller.signal }))
    ).rejects.toMatchObject({ code: 'provider_empty_completion' });
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it('wraps a client without changing its identity or a first-try answer', async () => {
    const answer = { content: 'ok', toolCalls: [] };
    const client = withEmptyCompletionRetry({ id: 'm', generate: async () => answer });
    expect(client.id).toBe('m');
    expect(await client.generate(request())).toBe(answer);
  });
});
