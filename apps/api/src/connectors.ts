import { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ConnectorAuthorizationError, type ConnectorAuthorizationService } from '@keeco/credentials';

/**
 * T6 连接器授权 HTTP 入口 — the user's connected external-service accounts.
 *
 * Routes stay thin (validate → map errors → call the service): the
 * authorization lifecycle, scope rules and revoke propagation live in the
 * credential seam's ConnectorAuthorizationService, and every response is a
 * presence view — the sealed credential material never crosses this surface,
 * never enters an AgentSpec, and never appears in a run binding.
 *
 * /api/v1/* with no self/center prefixes; data scoping comes from the
 * authenticated principal (own authorizations + organization-shared ones).
 */

const connectRequestSchema = z.strictObject({
  connectorId: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9-]*$/, 'connectorId must be a lowercase identifier'),
  visibility: z.enum(['personal', 'organization']).default('personal'),
  /** Adapter-interpreted consent/account payload (opaque to the route). */
  account: z.record(z.string(), z.unknown())
});

const authorizationRefSchema = z.strictObject({
  authorizationId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^(?:ca-)?[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'authorizationId must be a UUID v7')
});

const STATUS_OF_CODE: Record<string, number> = {
  connector_invalid_input: 400,
  connector_unknown: 400,
  connector_not_found: 404,
  connector_unauthorized: 403,
  connector_scope_insufficient: 403,
  connector_revoked: 409,
  connector_expired: 409
};

export interface ConnectorRouteOptions {
  authorizations: ConnectorAuthorizationService;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

export function registerConnectorRoutes(
  app: FastifyInstance,
  options: ConnectorRouteOptions
): void {
  const sendError = (
    request: FastifyRequest,
    reply: FastifyReply,
    status: number,
    code: string,
    message: string
  ) => {
    request.log.warn({ code }, 'connector route refused');
    reply.code(status).send({ error: { code, message } });
  };

  const requireActor = (
    request: FastifyRequest,
    reply: FastifyReply
  ): { tenantId: string; userId: string } | null => {
    const actor = options.resolveActor(request);
    if (!actor) {
      reply.code(401).send({
        error: { code: 'authentication_required', message: 'Authentication is required.' }
      });
      return null;
    }
    return actor;
  };

  const mapAuthorizationError = (request: FastifyRequest, reply: FastifyReply, error: unknown) => {
    if (error instanceof ConnectorAuthorizationError) {
      sendError(
        request,
        reply,
        STATUS_OF_CODE[error.code] ?? 400,
        error.code,
        error.message
      );
      return;
    }
    sendError(
      request,
      reply,
      500,
      'connector_authorization_failed',
      error instanceof Error ? error.message : 'Connector authorization failed'
    );
  };

  /** Public capability catalog: adapters + operations, zero account facts. */
  app.get('/api/v1/connectors', async (request, reply) => {
    if (!requireActor(request, reply)) return reply;
    return reply.send({ connectors: options.authorizations.catalog() });
  });

  /** The caller's own authorizations plus organization-shared ones. */
  app.get('/api/v1/connector-authorizations', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return reply;
    const authorizations = await options.authorizations.list(actor.tenantId, actor.userId);
    return reply.send({ authorizations });
  });

  /** Connect one account (账号选择): consent input → ONE sealed authorization. */
  app.post('/api/v1/connector-authorizations', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return reply;
    const parsed = connectRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      sendError(request, reply, 400, 'invalid_request', '连接请求不合法。');
      return reply;
    }
    try {
      const authorization = await options.authorizations.connect({
        tenantId: actor.tenantId,
        userId: actor.userId,
        connectorId: parsed.data.connectorId,
        visibility: parsed.data.visibility,
        account: parsed.data.account
      });
      return reply.code(201).send({ authorization });
    } catch (error) {
      mapAuthorizationError(request, reply, error);
      return reply;
    }
  });

  /** Revoke (撤销传播): owner-only; every later resolution refuses. */
  app.post('/api/v1/connector-authorizations/:authorizationId/revoke', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return reply;
    const parsed = authorizationRefSchema.safeParse(request.params);
    if (!parsed.success) {
      sendError(request, reply, 400, 'invalid_request', '授权引用不合法。');
      return reply;
    }
    try {
      const authorization = await options.authorizations.revoke(
        actor.tenantId,
        actor.userId,
        parsed.data.authorizationId
      );
      return reply.send({ authorization });
    } catch (error) {
      mapAuthorizationError(request, reply, error);
      return reply;
    }
  });

  /** Explicit refresh: rotates the sealed material under the store lock. */
  app.post('/api/v1/connector-authorizations/:authorizationId/refresh', async (request, reply) => {
    const actor = requireActor(request, reply);
    if (!actor) return reply;
    const parsed = authorizationRefSchema.safeParse(request.params);
    if (!parsed.success) {
      sendError(request, reply, 400, 'invalid_request', '授权引用不合法。');
      return reply;
    }
    try {
      const authorization = await options.authorizations.refresh(
        actor.tenantId,
        parsed.data.authorizationId
      );
      return reply.send({ authorization });
    } catch (error) {
      mapAuthorizationError(request, reply, error);
      return reply;
    }
  });
}
