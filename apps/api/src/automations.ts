import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Legacy automation surface (`/api/v1/automation-tasks`, `/api/v1/automation-runs`)
 * consumed by the imported AutomationPage.
 *
 * The automation domain has not been migrated into KeeCo yet. Reads answer
 * with an honest empty list so the page renders its empty state; every write
 * is rejected with a clear, non-retryable 501 instead of silently dropping
 * or faking a persisted task. Migration of the legacy scheduler replaces
 * these stubs with the real domain service.
 */

function notMigrated(reply: FastifyReply, request: FastifyRequest, what: string): FastifyReply {
  return reply.code(501).send({
    error: {
      code: 'automation_not_migrated',
      message: `${what} is not available yet: the automation domain is pending migration.`,
      requestId: request.id
    }
  });
}

export function registerAutomationRoutes(app: FastifyInstance): void {
  app.get('/api/v1/automation-tasks', async (_request, reply) =>
    reply.send({ data: [], total: 0, hasMore: false })
  );

  app.get('/api/v1/automation-tasks/write-result', async (_request, reply) => reply.send({}));

  app.get('/api/v1/automation-tasks/detail', async (request, reply) =>
    reply.code(404).send({
      error: {
        code: 'automation_task_not_found',
        message: 'Automation task not found.',
        requestId: request.id
      }
    })
  );

  app.get('/api/v1/automation-runs', async (_request, reply) =>
    reply.send({ data: [], total: 0, hasMore: false })
  );

  app.post('/api/v1/automation-tasks', async (request, reply) =>
    notMigrated(reply, request, 'Automation task creation')
  );

  app.post('/api/v1/automation-tasks/update', async (request, reply) =>
    notMigrated(reply, request, 'Automation task update')
  );

  app.post('/api/v1/automation-tasks/enablement', async (request, reply) =>
    notMigrated(reply, request, 'Automation task enablement')
  );

  app.post('/api/v1/automation-tasks/delete', async (request, reply) =>
    notMigrated(reply, request, 'Automation task deletion')
  );
}
