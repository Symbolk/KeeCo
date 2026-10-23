import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { newSessionToken, type OutboundCredentialPort, type SqliteAccountConnections } from '@keeco/identity';
import { createDeviceAuthorizationFlow, deviceAuthorizationInputSchema } from '@keeco/execution-plane';

/**
 * Fastify registrar over the SHARED Node-free device-authorization owner
 * (local-account-connection-core.ts — the same core the mobile trusted host
 * composes). This layer owns only HTTP concerns: the account actor, the
 * same-origin admission for the browser-driven routes, no-store caching,
 * `coordinate` serialization and the frozen error/status mapping. The flow's
 * decisions (origin admission, preview/consume, the durable cancellation
 * proof, revoke ladder) live in the core, unchanged.
 */
export function registerLocalAccountConnection(
  app: FastifyInstance,
  deps: {
    links: SqliteAccountConnections;
    credentials: OutboundCredentialPort;
    actor(request: FastifyRequest): { accountId?: string } | null;
    coordinate<T>(work: () => Promise<T>): Promise<T>;
    fetchImpl?: typeof fetch;
  }
) {
  const flow = createDeviceAuthorizationFlow({
    links: deps.links,
    credentials: deps.credentials,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    newDeviceKey: newSessionToken,
    deviceName: 'KeeCo 桌面应用',
    userAgent: 'KeeCo Desktop'
  });
  app.get('/api/v1/account/connection', async (request, reply) => {
    const accountId = deps.actor(request)?.accountId;
    if (!accountId) return reply.code(401).send();
    return flow.listConnections(accountId);
  });
  for (const action of ['start', 'status', 'cancel'] as const) {
    app.post(`/api/v1/account/connection/authorization/${action}`, async (request, reply) => {
      const accountId = deps.actor(request)?.accountId;
      if (!accountId) return reply.code(401).send();
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send();
      reply.header('Cache-Control', 'no-store');
      try {
        return await deps.coordinate(async () => {
          if (action === 'start') {
            const input = z.strictObject({ origin: z.string().max(2048) }).parse(request.body);
            return flow.authorizationStart(accountId, input);
          }
          if (action === 'cancel') return flow.authorizationCancel(accountId);
          return flow.authorizationStatus(accountId);
        });
      } catch (error) {
        return reply.code(409).send({
          error: {
            code: 'device_authorization_not_completed',
            message:
              error instanceof z.ZodError
                ? '授权响应无效，请重新发起。'
                : error instanceof Error
                  ? error.message
                  : '授权未完成。'
          }
        });
      }
    });
  }
  for (const action of ['preview', 'connect'] as const) {
    app.post(`/api/v1/account/connection/${action}`, async (request, reply) => {
      const localAccountId = deps.actor(request)?.accountId;
      if (!localAccountId) return reply.code(401).send();
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send();
      const parsed = deviceAuthorizationInputSchema.safeParse(request.body);
      if (!parsed.success)
        return reply
          .code(400)
          .send({ error: { code: 'invalid_authorization', message: '授权码格式无效。' } });
      try {
        return await deps.coordinate(async () =>
          flow.connectWithCode(localAccountId, parsed.data, action)
        );
      } catch (error) {
        return reply.code(409).send({
          error: {
            code: 'connection_not_completed',
            message:
              error instanceof z.ZodError
                ? '授权响应格式无效。'
                : error instanceof Error
                  ? error.message
                  : '连接未完成。'
          }
        });
      }
    });
  }
  app.post('/api/v1/account/connection/:id/revoke', async (request, reply) => {
    const accountId = deps.actor(request)?.accountId;
    if (!accountId) return reply.code(401).send();
    if (request.headers.origin !== `${request.protocol}://${request.host}`)
      return reply.code(403).send();
    return deps.coordinate(async () => {
      const outcome = await flow.revokeConnection(
        accountId,
        (request.params as { id: string }).id
      );
      if (outcome.kind === 'missing') return reply.code(404).send();
      if (outcome.kind === 'proof_unavailable')
        return reply.code(409).send({
          error: {
            code: 'revocation_proof_unavailable',
            message: '设备凭据不可用，请在 Web 的登录设备页面撤销此设备。'
          }
        });
      if (outcome.kind === 'revocation_pending')
        return reply.code(202).send({ state: 'revocation_pending' });
      return { state: 'revoked' };
    });
  });
}
