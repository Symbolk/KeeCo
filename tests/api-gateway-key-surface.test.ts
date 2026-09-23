import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { isEntityId } from '@keeco/ids';
import { registerGatewayRoutes } from '../apps/api/src/gateway.js';
import { registerSelfGatewayRoutes } from '../apps/api/src/self-gateway.js';

/**
 * API-key gateway surface (P19 batch 25): the OpenAI-compatible inference
 * endpoints external coding agents call with `Authorization: Bearer <key>`.
 * Assertions mirror the frontend contract (src/client/shared/api/gateway.ts):
 * the model list envelope, the chat.completion envelope, and fail-closed 401
 * admission for missing/invalid keys.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function makeKeys(overrides: {
  tenantId?: string;
  userId?: string | null;
  serviceAccountId?: string | null;
  fail?: boolean;
}) {
  return {
    verify: async (token: string) => {
      if (overrides.fail || token !== 'gk_valid') throw new Error('gateway_key_invalid');
      return {
        id: 'key_1',
        tenantId: overrides.tenantId ?? 'tenant-a',
        name: 'test key',
        tokenPreview: 'gk_test…',
        status: 'active',
        userId: overrides.userId ?? null,
        serviceAccountId: overrides.serviceAccountId ?? null,
        createdAt: new Date(),
        updatedAt: new Date()
      };
    }
  };
}

async function app(options: {
  keys: ReturnType<typeof makeKeys> | null;
  modelCall?: null | ((input: unknown) => Promise<{ content: string; usage: object }>);
}): Promise<FastifyInstance> {
  const server = Fastify({ logger: false });
  server.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) =>
    done(null, JSON.parse(body as string))
  );
  registerGatewayRoutes(server, {
    keys: options.keys as never,
    modelCall: (options.modelCall ?? null) as never,
    listAuthorizedModels: async (tenantId) =>
      tenantId === 'tenant-a' ? [{ id: 'keeco/test', name: 'Test Model' }] : []
  });
  cleanup.push(() => server.close());
  return server;
}

describe('API-key gateway surface', () => {
  it('lists authorized models for the key tenant (OpenAI list shape)', async () => {
    const server = await app({ keys: makeKeys({ userId: 'user-1' }) });
    const ok = await server.inject({
      url: '/api/gateway/v1/models',
      headers: { authorization: 'Bearer gk_valid' }
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({
      object: 'list',
      data: [{ id: 'keeco/test', object: 'model', owned_by: 'keeco', created: 0 }]
    });

    const noHeader = await server.inject({ url: '/api/gateway/v1/models' });
    expect(noHeader.statusCode).toBe(401);
    expect(noHeader.json().error.code).toBe('invalid_api_key');

    const bad = await server.inject({
      url: '/api/gateway/v1/models',
      headers: { authorization: 'Bearer gk_wrong' }
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('invalid_api_key');
  });

  it('service-account keys act as their service subject for inference', async () => {
    const calls: unknown[] = [];
    const server = await app({
      keys: makeKeys({ serviceAccountId: 'svc-agent' }),
      modelCall: async (input) => {
        calls.push(input);
        return {
          content: 'gateway reply',
          usage: { promptTokens: 3, completionTokens: 4, totalTokens: 7 }
        };
      }
    });
    const ok = await server.inject({
      method: 'POST',
      url: '/api/gateway/v1/chat/completions',
      headers: { authorization: 'Bearer gk_valid' },
      payload: { model: 'keeco/test', messages: [{ role: 'user', content: 'hi' }] }
    });
    expect(ok.statusCode).toBe(200);
    expect(isEntityId(ok.json().id)).toBe(true);
    expect(ok.json()).toMatchObject({
      object: 'chat.completion',
      model: 'keeco/test',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'gateway reply' },
          finish_reason: 'stop'
        }
      ],
      usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 }
    });
    expect(calls).toHaveLength(1);

    const repeated = await server.inject({
      method: 'POST',
      url: '/api/gateway/v1/chat/completions',
      headers: { authorization: 'Bearer gk_valid' },
      payload: { model: 'keeco/test', messages: [{ role: 'user', content: 'hi' }] }
    });
    expect(repeated.statusCode).toBe(200);
    expect(isEntityId(repeated.json().id)).toBe(true);
    expect(repeated.json().id).not.toBe(ok.json().id);

    const noModel = await server.inject({
      method: 'POST',
      url: '/api/gateway/v1/chat/completions',
      headers: { authorization: 'Bearer gk_valid' },
      payload: { messages: [{ role: 'user', content: 'hi' }] }
    });
    expect(noModel.statusCode).toBe(400);

    const noMessages = await server.inject({
      method: 'POST',
      url: '/api/gateway/v1/chat/completions',
      headers: { authorization: 'Bearer gk_valid' },
      payload: { model: 'keeco/test', messages: [] }
    });
    expect(noMessages.statusCode).toBe(400);

    const anonymous = await server.inject({
      method: 'POST',
      url: '/api/gateway/v1/chat/completions',
      payload: { model: 'keeco/test', messages: [{ role: 'user', content: 'hi' }] }
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it('honest boundaries: GET on the POST route 405s, uncomposed variants 503, BaseURL prefixes 404', async () => {
    const server = await app({ keys: makeKeys({ userId: 'user-1' }) });
    const authz = { authorization: 'Bearer gk_valid' };

    const getChat = await server.inject({
      url: '/api/gateway/v1/chat/completions',
      headers: authz
    });
    expect(getChat.statusCode).toBe(405);

    const responses = await server.inject({ url: '/api/gateway/v1/responses', headers: authz });
    expect(responses.statusCode).toBe(503);
    expect(responses.json().error.code).toBe('gateway_protocol_unavailable');

    const embeddings = await server.inject({ url: '/api/gateway/v1/embeddings', headers: authz });
    expect(embeddings.statusCode).toBe(503);

    const anthropicMessages = await server.inject({
      url: '/api/gateway/anthropic/v1/messages',
      headers: authz
    });
    expect(anthropicMessages.statusCode).toBe(503);

    const geminiTemplate = await server.inject({
      method: 'POST',
      url: '/api/gateway/v1/models/gemini-pro:generateContent',
      headers: authz,
      payload: {}
    });
    expect(geminiTemplate.statusCode).toBe(503);

    const anthropicBase = await server.inject({ url: '/api/gateway/anthropic', headers: authz });
    expect(anthropicBase.statusCode).toBe(404);

    const anthropicV1 = await server.inject({ url: '/api/gateway/anthropic/v1', headers: authz });
    expect(anthropicV1.statusCode).toBe(404);
  });
});

describe('session gateway completion IDs', () => {
  it('mints unprefixed UUID v7 IDs for separate responses', async () => {
    const server = Fastify({ logger: false });
    cleanup.push(() => server.close());
    registerSelfGatewayRoutes(server, {
      pool: null as never,
      keys: null,
      modelCall: async () => ({ content: 'reply' }),
      listAuthorizedModels: async () => [],
      resolveActor: () => ({ tenantId: 'tenant-a', userId: 'user-a' })
    });
    const body = { model: 'model-a', messages: [{ role: 'user', content: 'hi' }] };
    const first = await server.inject({
      method: 'POST',
      url: '/api/self/v1/gateway/chat/completions',
      payload: body
    });
    const second = await server.inject({
      method: 'POST',
      url: '/api/self/v1/gateway/chat/completions',
      payload: body
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(isEntityId(first.json().id)).toBe(true);
    expect(isEntityId(second.json().id)).toBe(true);
    expect(second.json().id).not.toBe(first.json().id);
  });
});
