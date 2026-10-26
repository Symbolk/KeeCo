import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  NotificationError,
  NotificationPushError,
  type NotificationWebPush,
  type PushActor,
  type Notification,
  type NotificationService
} from '@keeco/notifications';
import { notificationPushRequestSchema } from '@keeco/contracts';
import { z } from 'zod';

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
  push?: NotificationWebPush;
  pushActor?: (request: FastifyRequest) => PushActor | null;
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
    const actor = options.pushActor?.(request);
    if (!options.push || !actor) return { available: false, publicKey: null, subscriptions: [] };
    return options.push.status(actor);
  });
  for (const action of ['subscribe', 'unsubscribe'] as const) {
    app.post(`/api/self/v1/notifications/push/${action}`, async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      if (request.headers.origin !== new URL(`${request.protocol}://${request.host}`).origin)
        return reply.code(403).send();
      const actor = options.pushActor?.(request);
      if (!actor) return reply.code(401).send();
      if (!options.push)
        return reply
          .code(503)
          .send({ error: { code: 'push_unavailable', message: '推送服务暂不可用。' } });
      try {
        if (action === 'subscribe') {
          const body = notificationPushRequestSchema.parse(request.body);
          if (body.accountId && body.accountId !== actor.accountId)
            return reply
              .code(409)
              .send({
                error: {
                  code: 'push_account_changed',
                  message: '账号已变化，请在当前账号重新启用通知。'
                }
              });
          return await options.push.subscribe(actor, body.subscription);
        }
        const { id } = z.strictObject({ id: z.uuidv7() }).parse(request.body);
        await options.push.unsubscribe(actor, id);
        return { ok: true };
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'push_invalid', message: '通知订阅无效，请重试。' } });
        if (error instanceof NotificationPushError)
          return reply
            .code(error.status)
            .send({ error: { code: error.code, message: '通知订阅未保存，请重新登录或重试。' } });
        return reply
          .code(503)
          .send({ error: { code: 'push_unavailable', message: '通知订阅未保存，请稍后重试。' } });
      }
    });
  }

  app.get('/api/self/v1/notifications', async (request, reply) => {
    const actor = resolveActor(request);
    if (!actor) return fail(reply, request, 401, 'authentication_required', '请先验证账号身份。');
    const raw = (request.query as { limit?: string }).limit;
    // Legacy strconv.Atoi: unparsable limits fall back to the default page.
    const parsed = raw === undefined ? 0 : Number.parseInt(raw, 10);
    const limit = Number.isNaN(parsed) ? 0 : parsed;
    try {
      const result = await service.list(actor.tenantId, actor.userId, limit);
      return reply.send({ data: result.data.map(toWire), unreadCount: result.unreadCount });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/notifications/read/update', async (request, reply) => {
    const actor = resolveActor(request);
    if (!actor) return fail(reply, request, 401, 'authentication_required', '请先验证账号身份。');
    const id = (request.query as { id?: string }).id ?? '';
    try {
      const notification = await service.markRead(actor.tenantId, actor.userId, id);
      return reply.send(toWire(notification));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });
}
