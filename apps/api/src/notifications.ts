import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  NotificationError,
  type Notification,
  type NotificationInvocation,
  type NotificationService
} from '@keeco/plugins/notifications';

/**
 * Notification REST surface (P15 batch 1), ported from the legacy Go
 * `notifications/transport/http`. Session-guarded owner scope only; there is
 * deliberately no public create route — Create is an internal module port.
 * Wire shape matches the legacy frontend contract: list answers
 * {data, unreadCount}; readAt is omitted while unread.
 */

export interface NotificationRouteOptions {
  service: NotificationService;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
  invocation?: (request: FastifyRequest) => NotificationInvocation | null;
  withReadPolicy?<T>(
    request: FastifyRequest,
    capability: 'notifications.read' | 'notifications.markRead',
    action: () => Promise<T>
  ): Promise<T>;
  hasPushAccountSession?: (request: FastifyRequest) => boolean;
}

const ERROR_STATUS: Record<string, number> = {
  notification_invalid: 400,
  notification_not_found: 404,
  notification_unavailable: 503
};

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

function toWire(notification: Notification) {
  return {
    id: notification.id,
    tenantId: notification.tenantId,
    userId: notification.userId,
    title: notification.title,
    body: notification.body,
    level: notification.level,
    actionLabel: notification.actionLabel,
    actionRoute: notification.actionRoute,
    ...(notification.readAt === null ? {} : { readAt: notification.readAt.toISOString() }),
    createdAt: notification.createdAt.toISOString(),
    updatedAt: notification.updatedAt.toISOString()
  };
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  if (error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number') {
    fail(
      reply,
      request,
      error.statusCode,
      'notification_access_denied',
      'notificationPublicMessage' in error && typeof error.notificationPublicMessage === 'string'
        ? error.notificationPublicMessage
        : '通知操作未获授权或状态已变化，请重试。'
    );
    return;
  }
  if (error instanceof NotificationError) {
    fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
    return;
  }
  fail(reply, request, 503, 'notification_unavailable', 'Notification service is unavailable.');
}

export function registerNotificationRoutes(
  app: FastifyInstance,
  options: NotificationRouteOptions
): void {
  const { service, resolveActor } = options;

  app.get('/api/self/v1/notifications/push', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    if (!resolveActor(request)) return reply.code(401).send();
    return { available: false, publicKey: null, subscriptions: [] };
  });
  for (const action of ['subscribe', 'unsubscribe'] as const) {
    app.post(`/api/self/v1/notifications/push/${action}`, async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      if (request.headers.origin !== new URL(`${request.protocol}://${request.host}`).origin)
        return reply.code(403).send();
      if (!options.hasPushAccountSession?.(request)) return reply.code(401).send();
      return reply
        .code(503)
        .send({ error: { code: 'push_unavailable', message: '推送服务暂不可用。' } });
    });
  }

  const withPolicy: NonNullable<NotificationRouteOptions['withReadPolicy']> =
    options.withReadPolicy ?? ((_request, _capability, action) => action());
  const consumer = (request: FastifyRequest) => {
    if (!options.invocation) return service;
    const invocation = options.invocation(request);
    if (!invocation)
      throw Object.assign(new Error('notification_invocation_required'), { statusCode: 403 });
    return service.forInvocation(invocation);
  };
  for (const path of ['/api/v1/notifications', '/api/self/v1/notifications'])
    app.get(path, async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const actor = resolveActor(request);
      if (!actor) return fail(reply, request, 401, 'authentication_required', '请先验证账号身份。');
      const raw = (request.query as { limit?: string }).limit;
      // Legacy strconv.Atoi: unparsable limits fall back to the default page.
      const parsed = raw === undefined ? 0 : Number.parseInt(raw, 10);
      const limit = Number.isNaN(parsed) ? 0 : parsed;
      try {
        const result = await withPolicy(request, 'notifications.read', () =>
          consumer(request).list(actor.tenantId, actor.userId, limit)
        );
        return reply.send({ data: result.data.map(toWire), unreadCount: result.unreadCount });
      } catch (error) {
        return sendError(error, request, reply);
      }
    });

  for (const path of ['/api/v1/notifications/:id/read', '/api/self/v1/notifications/read/update'])
    app.post(path, async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const actor = resolveActor(request);
      if (!actor) return fail(reply, request, 401, 'authentication_required', '请先验证账号身份。');
      const id =
        (request.params as { id?: string }).id ?? (request.query as { id?: string }).id ?? '';
      try {
        const notification = await withPolicy(request, 'notifications.markRead', () =>
          consumer(request).markRead(actor.tenantId, actor.userId, id)
        );
        // The legacy URL intentionally returns less data: writing read state never grants body access.
        return reply.send({
          id: notification.id,
          readAt: notification.readAt?.toISOString() ?? null,
          updatedAt: notification.updatedAt.toISOString()
        });
      } catch (error) {
        return sendError(error, request, reply);
      }
    });
}
