import {
  nativeGatewayInference,
  registerNativeMediaRoutes,
  type NativeGatewayOptions
} from './gateway-native.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';
import {
  securityPolicyRefusal,
  type GatewaySecurityPolicyService,
  type GatewayKeyService
} from '@keeco/model-gateway';
import { TLSSocket } from 'node:tls';

/**
 * Self-service MaaS gateway — the session-authenticated inference surface
 * the frontend calls with the browser cookie. Three groups:
 *
 * - API key management: the user's own gateway keys (list, create, delete)
 *   through the existing GatewayKeyService.
 * - Model listing: the OpenAI-compatible model list from the database model
 *   catalog the tenant is authorized to use.
 * - Inference endpoints: chat/completions proxies through the database
 *   model dispatch client (resolve → authorize → provider HTTP call →
 *   meter). The anthropic/responses protocol variants and the GET history
 *   reads answer honest 503 until those adapters compose.
 */

export interface SelfGatewayRouteOptions extends NativeGatewayOptions {
  pool: Pool;
  keys: GatewayKeyService | null;
  securityPolicies?: GatewaySecurityPolicyService;
  /**
   * Ad-hoc (non-dispatched) session inference: per-request principal AND
   * identifier, resolved through the same single verified resolution as
   * dispatched runs but WITHOUT fabricating a trusted InvocationContext —
   * the ModelClient port reserves that for sealed run bindings and refuses
   * hand-built ones (model_route_drift).
   */
  modelCall:
    | ((input: {
        tenantId: string;
        userId: string;
        modelIdentifier: string;
        generate: { transcript: unknown[]; tools: unknown[]; stream: boolean };
      }) => Promise<{
        content?: string | null;
        usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
      }>)
    | null;
  /** Authorized model identifiers for the tenant (from the model catalog). */
  listAuthorizedModels: (
    tenantId: string,
    userId?: string
  ) => Promise<Array<{ id: string; name: string }>>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

export function registerSelfGatewayRoutes(
  app: FastifyInstance,
  options: SelfGatewayRouteOptions
): void {
  const { pool, keys, modelCall, listAuthorizedModels, resolveActor } = options;

  const requireActor = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = resolveActor(request);
    if (!actor) {
      reply.code(401).send({
        error: { code: 'authentication_required', message: 'Authentication is required.' }
      });
      return null;
    }
    return actor;
  };

  // ---- API key management ----
  app.get('/api/self/v1/gateway/api-keys', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    if (!keys) {
      return reply.code(503).send({
        error: { code: 'gateway_unavailable', message: 'Gateway key management is unavailable.' }
      });
    }
    const rows = await pool.query<QueryResultRow>(
      `SELECT id, name, token_preview, status, created_at, updated_at FROM gateway_api_keys
       WHERE tenant_id = $1 AND (service_account_id IS NULL OR service_account_id = '') AND status <> 'revoked'
       ORDER BY created_at DESC`,
      [actor.tenantId]
    );
    return reply.send({
      data: rows.rows.map((row) => ({
        id: row['id'],
        name: row['name'],
        keyPreview: row['token_preview'],
        status: row['status'],
        createdAt: new Date(String(row['created_at'])).toISOString(),
        updatedAt: new Date(String(row['updated_at'])).toISOString()
      }))
    });
  });

  app.post('/api/self/v1/gateway/api-keys', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    if (!keys) {
      return reply.code(503).send({
        error: { code: 'gateway_unavailable', message: 'Gateway key management is unavailable.' }
      });
    }
    const body = (request.body ?? {}) as { name?: string };
    const name = String(body['name'] ?? '').trim();
    if (name === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'name is required.' } });
    }
    const created = await keys.create({
      tenantId: actor.tenantId,
      name,
      userId: actor.userId,
      scopes: {}
    });
    return reply.code(201).send({
      id: created.key.id,
      name: created.key.name,
      keyPreview: created.key.tokenPreview,
      status: created.key.status,
      token: created.token,
      createdAt: new Date().toISOString()
    });
  });

  app.post('/api/self/v1/gateway/api-keys/delete', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    if (!keys) {
      return reply.code(503).send({
        error: { code: 'gateway_unavailable', message: 'Gateway key management is unavailable.' }
      });
    }
    const body = (request.body ?? {}) as { id?: string };
    const id = String(body['id'] ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'id is required.' } });
    }
    const revoked = await keys.revoke(actor.tenantId, id);
    return reply.send({ id: revoked.id, status: revoked.status });
  });

  // ---- model listing (OpenAI-compatible shape) ----
  app.get('/api/self/v1/gateway/models', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const models = await listAuthorizedModels(actor.tenantId, actor.userId);
    return reply.send({
      object: 'list',
      data: models.map((m) => ({
        id: m.id,
        object: 'model',
        owned_by: 'keeco',
        created: 0
      }))
    });
  });

  // ---- inference: chat/completions ----
  app.post(
    '/api/self/v1/gateway/chat/completions',
    { bodyLimit: 64 * 1024 * 1024 },
    async (request, reply) => {
      const actor = await requireActor(request, reply);
      if (!actor) return reply;
      if (options.nativeCall)
        return nativeGatewayInference(request, reply, actor, options, 'openai.chat');
      if (!modelCall) {
        return reply.code(503).send({
          error: {
            code: 'model_dispatch_unavailable',
            message: 'The session model inference plane is not composed.'
          }
        });
      }
      const body = (request.body ?? {}) as {
        model?: string;
        messages?: Array<{ role: string; content: string }>;
        stream?: boolean;
      };
      const model = String(body['model'] ?? '').trim();
      if (model === '') {
        return reply
          .status(400)
          .send({ error: { code: 'invalid_request', message: 'model is required.' } });
      }
      const messages = body['messages'] ?? [];
      if (!Array.isArray(messages) || messages.length === 0) {
        return reply.status(400).send({
          error: { code: 'invalid_request', message: 'messages must be a non-empty array.' }
        });
      }
      const policy = await options.securityPolicies?.get(actor.tenantId);
      if (policy) {
        const refusal = securityPolicyRefusal(policy, {
          body: request.body,
          mtls: request.raw.socket instanceof TLSSocket && request.raw.socket.authorized
        });
        if (refusal)
          return reply.code(refusal === 'body_too_large' ? 413 : 403).send({
            error: { code: refusal, message: 'Gateway security policy denied the request.' }
          });
      }
      if (
        body.stream ||
        messages.some(
          (message) =>
            typeof message.content !== 'string' ||
            !['user', 'assistant', 'system'].includes(message.role)
        ) ||
        ('tools' in body && Array.isArray(body.tools) && body.tools.length)
      )
        return reply.code(503).send({
          error: {
            code: 'gateway_protocol_unavailable',
            message: 'This request requires the native model gateway.'
          }
        });
      // Map the OpenAI wire shape to the runtime's transcript format, execute
      // through the dispatch client, and map back. Non-streaming only here;
      // SSE assembly composes with the streaming adapter set.
      const transcript = messages.map((msg) => ({
        role: msg.role === 'assistant' ? 'assistant' : msg.role === 'system' ? 'system' : 'user',
        content: [{ type: 'text', text: String(msg.content ?? '') }]
      }));
      if (policy?.systemPrompt)
        transcript.unshift({
          role: 'system',
          content: [{ type: 'text', text: policy.systemPrompt }]
        });
      try {
        const response = await modelCall({
          tenantId: actor.tenantId,
          userId: actor.userId,
          modelIdentifier: model,
          generate: { transcript, tools: [], stream: false }
        });
        if (
          policy &&
          securityPolicyRefusal(policy, {
            body: request.body,
            mtls: false,
            output: response.content ?? ''
          })
        )
          return reply.code(403).send({
            error: {
              code: 'security_rule_denied',
              message: 'Gateway security policy denied the response.'
            }
          });
        return reply.send({
          id: newEntityId(),
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: response.content ?? '' },
              finish_reason: 'stop'
            }
          ],
          usage: {
            prompt_tokens: response.usage?.promptTokens ?? 0,
            completion_tokens: response.usage?.completionTokens ?? 0,
            total_tokens: response.usage?.totalTokens ?? 0
          }
        });
      } catch (error) {
        return reply.code(502).send({
          error: {
            code: 'model_dispatch_failed',
            message: `The model dispatch failed: ${error instanceof Error ? error.message : 'unknown'}`
          }
        });
      }
    }
  );

  // ---- honest boundaries for uncomposed protocol surfaces ----
  // Registered with literal paths (not a loop) so static route discovery in
  // scripts/lib/api-coverage.mjs can attribute them to this file.
  app.get('/api/self/v1/gateway', async (_request, reply) => {
    return reply.code(405).send({
      error: {
        code: 'method_not_allowed',
        message: 'Use POST for inference on this endpoint.'
      }
    });
  });
  app.get('/api/self/v1/gateway/anthropic/messages', async (_request, reply) => {
    return reply.code(405).send({
      error: {
        code: 'method_not_allowed',
        message: 'Use POST for inference on this endpoint.'
      }
    });
  });
  app.get('/api/self/v1/gateway/responses', async (_request, reply) => {
    return reply.code(405).send({
      error: {
        code: 'method_not_allowed',
        message: 'Use POST for inference on this endpoint.'
      }
    });
  });

  // Gemini generateContent template (`models/{model}:generateContent`): one
  // path segment after /models/ carries both the model id and the action —
  // same fold as the /api/gateway/v1 surface (P19 batch 25).
  app.get('/api/self/v1/gateway/models/:model', async (_request, reply) => {
    return reply.code(405).send({
      error: {
        code: 'method_not_allowed',
        message: 'POST /api/self/v1/gateway/models/{model}:generateContent.'
      }
    });
  });
  app.post(
    '/api/self/v1/gateway/models/:model',
    { bodyLimit: 64 * 1024 * 1024 },
    async (request, reply) => {
      const actor = await requireActor(request, reply);
      if (!actor) return reply;
      const match = /^(.*):(generateContent|streamGenerateContent)$/.exec(
        (request.params as { model: string }).model
      );
      if (!match)
        return reply
          .code(400)
          .send({ error: { code: 'invalid_request', message: 'Unsupported Gemini action.' } });
      return nativeGatewayInference(
        request,
        reply,
        actor,
        options,
        'gemini.generate_content',
        match[2] === 'streamGenerateContent' ? 'stream' : 'inference',
        match[1]
      );
    }
  );
  // GET chat/completions (history read) — honest boundary
  app.get('/api/self/v1/gateway/chat/completions', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'gateway_history_unavailable',
        message:
          'Chat completion history reads require the usage tracing projection; not yet composed.'
      }
    });
  });
  app.post(
    '/api/self/v1/gateway/responses',
    { bodyLimit: 64 * 1024 * 1024 },
    async (request, reply) => {
      const actor = await requireActor(request, reply);
      if (!actor) return reply;
      return nativeGatewayInference(request, reply, actor, options, 'openai.responses');
    }
  );
  app.post(
    '/api/self/v1/gateway/embeddings',
    { bodyLimit: 64 * 1024 * 1024 },
    async (request, reply) => {
      const actor = await requireActor(request, reply);
      if (!actor) return reply;
      return nativeGatewayInference(request, reply, actor, options, 'openai.embeddings');
    }
  );
  app.post(
    '/api/self/v1/gateway/responses/input_tokens',
    { bodyLimit: 64 * 1024 * 1024 },
    async (request, reply) => {
      const actor = await requireActor(request, reply);
      return actor
        ? nativeGatewayInference(request, reply, actor, options, 'openai.responses', 'count_tokens')
        : reply;
    }
  );
  app.post(
    '/api/self/v1/gateway/anthropic/messages',
    { bodyLimit: 64 * 1024 * 1024 },
    async (request, reply) => {
      const actor = await requireActor(request, reply);
      if (!actor) return reply;
      return nativeGatewayInference(request, reply, actor, options, 'anthropic.messages');
    }
  );
  registerNativeMediaRoutes(app, '/api/self/v1/gateway', requireActor, options);
  app.post(
    '/api/self/v1/gateway/anthropic/messages/count_tokens',
    { bodyLimit: 64 * 1024 * 1024 },
    async (request, reply) => {
      const actor = await requireActor(request, reply);
      return actor
        ? nativeGatewayInference(
            request,
            reply,
            actor,
            options,
            'anthropic.messages',
            'count_tokens'
          )
        : reply;
    }
  );
}
