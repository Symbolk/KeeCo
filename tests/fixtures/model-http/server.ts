/**
 * Local OpenAI-compatible HTTP/SSE fixture (handoff §21.3; §27 R11 item 8:
 * 模型本地 HTTP/SSE 夹具覆盖实时流、usage、tool calls、取消、绑定/鉴权).
 *
 * A real node:http server on 127.0.0.1:<random> speaking the OpenAI Chat
 * Completions wire shape, so the REAL OpenAIChatModelAdapter exercises live
 * SSE delivery, usage mapping, tool-call fragment assembly, cancellation and
 * bearer authentication without any external provider or credential. The
 * server records every request (method/path/authorization/parsed body) for
 * binding assertions and counts CLIENT-side aborts — sockets the client
 * closed before the response finished — so cancellation claims carry
 * server-side evidence, not just a local rejection.
 *
 * The wire delays are real timers between real writes: a passing liveness
 * assertion proves the adapter forwards deltas as they arrive, never a
 * buffered-at-end replay.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { once } from 'node:events';

export interface RecordedModelRequest {
  method: string;
  path: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

/** One SSE chunk the fixture emits, in the OpenAI streaming shape. */
export type ModelFixtureFrame =
  | { type: 'reasoning'; text: string }
  | { type: 'text'; text: string }
  | {
      type: 'toolCall';
      index: number;
      id?: string;
      name?: string;
      arguments?: string;
    }
  | { type: 'finish'; reason: string }
  | {
      type: 'usage';
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
    };

export interface ModelFixtureJsonBehavior {
  kind: 'json';
  content: string;
  reasoning?: string;
  finishReason?: string;
  toolCalls?: { id: string; name: string; arguments: string }[];
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}

export interface ModelFixtureStreamBehavior {
  kind: 'stream';
  frames: ModelFixtureFrame[];
  /** Real delay between chunk writes — the liveness proof. */
  interChunkDelayMs: number;
  /** `done` writes [DONE] and ends cleanly; `destroy` kills the socket. */
  end: 'done' | 'destroy';
}

export type ModelFixtureBehavior = ModelFixtureJsonBehavior | ModelFixtureStreamBehavior;

export interface ModelHttpFixture {
  /** Base URL WITHOUT /v1 — the adapter appends the version segment. */
  baseUrl: string;
  readonly requests: RecordedModelRequest[];
  setBehavior(behavior: ModelFixtureBehavior): void;
  setApiKey(key: string): void;
  /** Sockets the CLIENT closed before the response finished (abort evidence). */
  clientAborts(): number;
  close(): Promise<void>;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function chunkOf(frame: ModelFixtureFrame): Record<string, unknown> {
  switch (frame.type) {
    case 'reasoning':
      return { choices: [{ index: 0, delta: { reasoning_content: frame.text } }] };
    case 'text':
      return { choices: [{ index: 0, delta: { content: frame.text } }] };
    case 'toolCall':
      return {
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: frame.index,
                  ...(frame.id === undefined ? {} : { id: frame.id }),
                  function: {
                    ...(frame.name === undefined ? {} : { name: frame.name }),
                    ...(frame.arguments === undefined ? {} : { arguments: frame.arguments })
                  }
                }
              ]
            }
          }
        ]
      };
    case 'finish':
      return { choices: [{ index: 0, delta: {}, finish_reason: frame.reason }] };
    case 'usage':
      return {
        choices: [],
        usage: {
          prompt_tokens: frame.promptTokens,
          completion_tokens: frame.completionTokens,
          total_tokens: frame.totalTokens
        }
      };
  }
}

export async function startModelHttpFixture(options: {
  apiKey: string;
  behavior: ModelFixtureBehavior;
}): Promise<ModelHttpFixture> {
  let behavior = options.behavior;
  let expectedApiKey = options.apiKey;
  const requests: RecordedModelRequest[] = [];
  let clientAborts = 0;

  const server = createServer(async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.on('error', () => undefined);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    let body: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        body = parsed as Record<string, unknown>;
    } catch {
      body = {};
    }
    const rawAuthorization = req.headers['authorization'];
    const authorization = Array.isArray(rawAuthorization) ? rawAuthorization[0] : rawAuthorization;
    requests.push({
      method: req.method ?? '',
      path: req.url ?? '/',
      authorization,
      body
    });
    if (authorization !== `Bearer ${expectedApiKey}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          error: { message: 'Incorrect API key provided', type: 'invalid_request_error' }
        })
      );
      return;
    }
    if (behavior.kind === 'json') {
      const message: Record<string, unknown> = {
        role: 'assistant',
        content: behavior.content,
        ...(behavior.reasoning === undefined ? {} : { reasoning_content: behavior.reasoning }),
        ...(behavior.toolCalls === undefined
          ? {}
          : {
              tool_calls: behavior.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments }
              }))
            })
      };
      const payload = {
        id: 'chatcmpl-fixture',
        object: 'chat.completion',
        created: 0,
        model: String(body['model'] ?? 'fixture'),
        choices: [{ index: 0, message, finish_reason: behavior.finishReason ?? 'stop' }],
        ...(behavior.usage === undefined
          ? {}
          : {
              usage: {
                prompt_tokens: behavior.usage.promptTokens,
                completion_tokens: behavior.usage.completionTokens,
                total_tokens: behavior.usage.totalTokens
              }
            })
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    let serverDestroyed = false;
    res.on('close', () => {
      if (!res.writableEnded && !serverDestroyed) clientAborts += 1;
    });
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache'
    });
    try {
      for (const frame of behavior.frames) {
        if (res.destroyed || res.socket?.destroyed) return;
        res.write(`data: ${JSON.stringify(chunkOf(frame))}\n\n`);
        await delay(behavior.interChunkDelayMs);
      }
      if (res.destroyed || res.socket?.destroyed) return;
      if (behavior.end === 'done') {
        res.write('data: [DONE]\n\n');
        res.end();
      } else {
        serverDestroyed = true;
        res.destroy();
      }
    } catch {
      // The client vanished mid-stream; its abort was already counted.
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('model fixture: no listening port');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    setBehavior: (next: ModelFixtureBehavior) => {
      behavior = next;
    },
    setApiKey: (key: string) => {
      expectedApiKey = key;
    },
    clientAborts: () => clientAborts,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  };
}

/** Poll until the check passes (bounded) — server-side evidence races slightly. */
export async function untilModel(check: () => boolean, attempts = 200): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (check()) return;
    await delay(5);
  }
  throw new Error('model fixture condition not reached');
}
