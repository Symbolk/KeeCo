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

  it('honest boundaries: GET on inference routes 405s, uncomposed POST variants 503, BaseURL prefixes 404', async () => {
    const server = await app({ keys: makeKeys({ userId: 'user-1' }) });
    const authz = { authorization: 'Bearer gk_valid' };

    const getChat = await server.inject({
      url: '/api/gateway/v1/chat/completions',
      headers: authz
    });
    expect(getChat.statusCode).toBe(405);

    const responses = await server.inject({ url: '/api/gateway/v1/responses', headers: authz });
    expect(responses.statusCode).toBe(405);
    expect(responses.json().error.code).toBe('method_not_allowed');

    const embeddings = await server.inject({ url: '/api/gateway/v1/embeddings', headers: authz });
    expect(embeddings.statusCode).toBe(405);

    const anthropicMessages = await server.inject({
      url: '/api/gateway/anthropic/v1/messages',
      headers: authz
    });
    expect(anthropicMessages.statusCode).toBe(405);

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

describe('self-service gateway API keys', () => {
  it('lists and revokes only the authenticated user personal keys', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes('AND id = $3')) {
          return { rowCount: params[2] === 'key-mine' ? 1 : 0, rows: [] };
        }
        return {
          rowCount: 1,
          rows: [
            {
              id: 'key-mine',
              tenant_id: 'tenant-a',
              user_id: 'user-a',
              name: 'Mine',
              token_preview: 'lkdg_mine…1234',
              status: 'active',
              purpose: 'coding_agent',
              app_kind: 'coding_agent',
              expires_at: null,
              last_used_at: null,
              created_at: new Date('2026-01-01T00:00:00.000Z'),
              updated_at: new Date('2026-01-01T00:00:00.000Z')
            }
          ]
        };
      }
    };
    const revoked: string[] = [];
    const keys = {
      revoke: async (_tenantId: string, id: string) => {
        revoked.push(id);
        return {
          id,
          tenantId: 'tenant-a',
          userId: 'user-a',
          name: 'Mine',
          tokenPreview: 'lkdg_mine…1234',
          scopes: {},
          status: 'revoked',
          expiresAt: null,
          lastUsedAt: null,
          revokedAt: '2026-01-01T00:00:01.000Z',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:01.000Z',
          serviceAccountId: null,
          purpose: 'coding_agent',
          appKind: 'coding_agent'
        };
      }
    };
    const server = Fastify({ logger: false });
    cleanup.push(() => server.close());
    registerSelfGatewayRoutes(server, {
      pool: pool as never,
      keys: keys as never,
      modelCall: null,
      listAuthorizedModels: async () => [],
      resolveActor: () => ({ tenantId: 'tenant-a', userId: 'user-a' })
    });

    const listed = await server.inject({
      url: '/api/self/v1/gateway/api-keys?purpose=coding_agent'
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(queries[0]?.params).toEqual(['tenant-a', 'user-a', 'coding_agent']);
    expect(queries[0]?.sql).toContain('user_id = $2');
    expect(listed.json().data).toEqual([
      expect.objectContaining({
        id: 'key-mine',
        tenantId: 'tenant-a',
        userId: 'user-a',
        tokenPreview: 'lkdg_mine…1234',
        purpose: 'coding_agent',
        appKind: 'coding_agent'
      })
    ]);

    const foreign = await server.inject({
      method: 'POST',
      url: '/api/self/v1/gateway/api-keys/delete?id=key-theirs'
    });
    expect(foreign.statusCode, foreign.body).toBe(404);
    expect(revoked).toEqual([]);

    const mine = await server.inject({
      method: 'POST',
      url: '/api/self/v1/gateway/api-keys/delete?id=key-mine'
    });
    expect(mine.statusCode, mine.body).toBe(200);
    expect(mine.json()).toMatchObject({
      id: 'key-mine',
      userId: 'user-a',
      status: 'revoked',
      tokenPreview: 'lkdg_mine…1234'
    });
    expect(revoked).toEqual(['key-mine']);
  });
});
