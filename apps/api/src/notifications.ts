import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  NotificationError,
  type Notification,
  type NotificationService
} from '@keeco/notifications';

/**
 * Notification REST surface (P15 batch 1), ported from the legacy Go
 * `notifications/transport/http`. Session-guarded owner scope only; there is
 * deliberately no public create route — Create is an internal module port.
 * Wire shape matches the legacy frontend contract: list answers
 * {data, unreadCount}; readAt is omitted while unread.
 */

export interface NotificationRouteOptions {
  service: NotificationService;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string };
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

  app.get('/api/self/v1/notifications', async (request, reply) => {
    const actor = resolveActor(request);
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
    const id = (request.query as { id?: string }).id ?? '';
    try {
      const notification = await service.markRead(actor.tenantId, actor.userId, id);
      return reply.send(toWire(notification));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });
}
