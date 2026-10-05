import { securityPolicyRefusal, type GatewaySecurityPolicyService } from '@keeco/model-gateway';
import { TLSSocket } from 'node:tls';
import { newEntityId } from '@keeco/ids';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { GatewayKeyService } from '@keeco/model-gateway';

/**
 * API-key gateway — the OpenAI-compatible inference surface external coding
 * agents call with `Authorization: Bearer <gateway key>`. The same verified
 * resolution underneath as the session-authenticated self gateway
 * (self-gateway.ts): model list from the tenant-authorized catalog, chat
 * completions proxied through the ad-hoc model dispatch client.
 *
 * Protocol variants whose serving adapters are not composed (anthropic
 * messages, responses, embeddings, gemini generateContent) answer honest 503
 * boundaries — never a fabricated envelope. The bare BaseURL prefixes the
 * documentation strings reference (`/api/gateway/anthropic`,
 * `/api/gateway/anthropic/v1`) hold no resource and answer 404.
 */

export interface GatewayRouteOptions {
  keys: GatewayKeyService | null;
  securityPolicies?: GatewaySecurityPolicyService;
  /** Same ad-hoc inference port the self gateway uses (see self-gateway.ts). */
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
  listAuthorizedModels: (tenantId: string) => Promise<Array<{ id: string; name: string }>>;
}

interface GatewayActor {
  tenantId: string;
  userId: string;
}

export function registerGatewayRoutes(app: FastifyInstance, options: GatewayRouteOptions): void {
  const { keys, modelCall, listAuthorizedModels } = options;

  /**
   * Bearer gateway-key admission, mirroring the websearch gateway profile:
   * service-account keys act as their service subject, personal keys as
   * their user. Anything unverifiable fails closed into 401.
   */
  const requireKey = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<GatewayActor | null> => {
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (token === '' || !keys) {
      reply.code(401).send({
        error: { code: 'invalid_api_key', message: 'A valid gateway API key is required.' }
      });
      return null;
    }
    try {
      const key = await keys.verify(token);
      const userId = key.serviceAccountId ?? key.userId ?? '';
      if (userId === '') {
        reply.code(401).send({
          error: { code: 'invalid_api_key', message: 'A valid gateway API key is required.' }
        });
        return null;
      }
      return { tenantId: key.tenantId, userId };
    } catch {
      reply.code(401).send({
        error: { code: 'invalid_api_key', message: 'A valid gateway API key is required.' }
      });
      return null;
    }
  };

  // ---- model listing (OpenAI-compatible shape) ----
  app.get('/api/gateway/v1/models', async (request, reply) => {
    const actor = await requireKey(request, reply);
    if (!actor) return reply;
    const models = await listAuthorizedModels(actor.tenantId);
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
  app.post('/api/gateway/v1/chat/completions', async (request, reply) => {
    const actor = await requireKey(request, reply);
    if (!actor) return reply;
    if (!modelCall) {
      return reply.code(503).send({
        error: {
          code: 'model_dispatch_unavailable',
          message: 'The gateway inference plane is not composed.'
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
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'model is required.' } });
    }
    const messages = body['messages'] ?? [];
    if (!Array.isArray(messages) || messages.length === 0) {
      return reply.code(400).send({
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
        return reply.code(403).send({
          error: { code: refusal, message: 'Gateway security policy denied the request.' }
        });
    }
    // Same mapping as the self gateway: OpenAI wire shape → runtime
    // transcript → dispatch → OpenAI completion envelope. Non-streaming.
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
  });

  // The inference route speaks POST only; a GET is a method mismatch, not a
  // missing dependency.
  app.get('/api/gateway/v1/chat/completions', async (_request, reply) => {
    return reply.code(405).send({
      error: {
        code: 'method_not_allowed',
        message: 'POST /api/gateway/v1/chat/completions with a gateway API key.'
      }
    });
  });

  // ---- honest boundaries: protocol variants whose serving adapters are
  // not composed. Literal registrations so static route discovery can
  // attribute each path to this file. ----
  app.get('/api/gateway/v1/responses', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'gateway_protocol_unavailable',
        message:
          'The responses-protocol inference surface requires protocol adapters not yet composed.'
      }
    });
  });
  app.post('/api/gateway/v1/responses', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'gateway_protocol_unavailable',
        message:
          'The responses-protocol inference surface requires protocol adapters not yet composed.'
      }
    });
  });
  app.get('/api/gateway/v1/embeddings', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'gateway_protocol_unavailable',
        message: 'The embeddings inference surface requires protocol adapters not yet composed.'
      }
    });
  });
  app.post('/api/gateway/v1/embeddings', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'gateway_protocol_unavailable',
        message: 'The embeddings inference surface requires protocol adapters not yet composed.'
      }
    });
  });
  // Gemini generateContent template (`models/{model}:generateContent`): one
  // path segment after /models/ carries both the model id and the action.
  app.get('/api/gateway/v1/models/:model', async (_request, reply) => {
    return reply.code(405).send({
      error: {
        code: 'method_not_allowed',
        message: 'POST /api/gateway/v1/models/{model}:generateContent.'
      }
    });
  });
  app.post('/api/gateway/v1/models/:model', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'gateway_protocol_unavailable',
        message: 'The gemini generateContent surface requires protocol adapters not yet composed.'
      }
    });
  });
  app.get('/api/gateway/anthropic/v1/messages', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'gateway_protocol_unavailable',
        message:
          'The anthropic-protocol inference surface requires protocol adapters not yet composed.'
      }
    });
  });
  app.post('/api/gateway/anthropic/v1/messages', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'gateway_protocol_unavailable',
        message:
          'The anthropic-protocol inference surface requires protocol adapters not yet composed.'
      }
    });
  });

  // Bare BaseURL prefixes referenced by the documentation strings: no
  // resource lives at these paths.
  app.get('/api/gateway/anthropic', async (_request, reply) => {
    return reply
      .code(404)
      .send({ error: { code: 'not_found', message: 'No resource at this BaseURL prefix.' } });
  });
  app.get('/api/gateway/anthropic/v1', async (_request, reply) => {
    return reply
      .code(404)
      .send({ error: { code: 'not_found', message: 'No resource at this BaseURL prefix.' } });
  });
}
