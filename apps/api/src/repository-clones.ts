import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  repositoryCloneRequestSchema,
  repositoryConnectionSchema,
  projectIdSchema
} from '@keeco/contracts';
import { ConnectionError, ConnectorInvokeError, type ConnectionsService } from '@keeco/connections';
import { ProjectError, type ProjectActor } from '@keeco/plugins/builtin/sessions';
import type { LocalRepositoryClones } from '@keeco/plugins/builtin/project-files';
import { z } from 'zod';

/** Available only where the trusted local host actually owns a folder picker and clone executor. */
export function registerRepositoryCloneRoutes(
  app: FastifyInstance,
  connections: ConnectionsService,
  clones: LocalRepositoryClones
) {
  const actor = (request: FastifyRequest, write = false): ProjectActor => {
    if (
      !request.localActor ||
      (write && request.headers.origin !== `${request.protocol}://${request.host}`)
    )
      throw new ProjectError('project_denied', '请从本机应用操作仓库克隆。');
    return request.localActor;
  };
  const use =
    (action: (request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      try {
        return await action(request);
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({
              error: {
                code: 'repository_clone_invalid',
                message: '请检查仓库、文件夹名称和选择状态。'
              }
            });
        if (error instanceof ProjectError)
          return reply
            .code(
              error.code === 'project_conflict' ? 409 : error.code === 'project_denied' ? 403 : 503
            )
            .send({ error: { code: error.code, message: error.message } });
        if (error instanceof ConnectionError || error instanceof ConnectorInvokeError)
          return reply
            .code(
              error.code === 'connector_scope_insufficient' ||
                error.code === 'connector_unauthorized' ||
                error.code === 'repository_access_denied'
                ? 403
                : 409
            )
            .send({ error: { code: error.code, message: error.message } });
        return reply
          .code(503)
          .send({
            error: {
              code: 'repository_clone_unavailable',
              message: '仓库克隆暂时不可用，请稍后重试。'
            }
          });
      }
    };
  app.get(
    '/api/v1/repository-clones',
    use(async (request) => ({ clones: await clones.list(actor(request)) }))
  );
  app.get(
    '/api/v1/repository-clones/:id',
    use(async (request) => ({
      clone: await clones.get(
        actor(request),
        z.object({ id: projectIdSchema }).parse(request.params).id
      )
    }))
  );
  app.post(
    '/api/v1/repository-clones/:id/cancel',
    use(async (request) => ({
      clone: await clones.cancel(
        actor(request, true),
        z.object({ id: projectIdSchema }).parse(request.params).id
      )
    }))
  );
  app.post(
    '/api/v1/repository-clones',
    use(async (request) => {
      const owner = actor(request, true);
      const { provider, connectionId, ...input } = repositoryConnectionSchema
        .extend(repositoryCloneRequestSchema.shape)
        .parse(request.body);
      return connections.invoke(
        owner.tenantId,
        owner.userId,
        { connectorId: provider, connectionId, operations: ['clone'] },
        'clone',
        input
      );
    })
  );
}
