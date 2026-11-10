import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isEntityId } from '@keeco/ids';
import { personalTodoCreateSchema, personalTodoUpdateSchema } from '@keeco/contracts';
import { PersonalTodos, TodoError } from '@keeco/plugins/builtin/personal-todos';
import { z } from 'zod';
export { PersonalTodos } from '@keeco/plugins/builtin/personal-todos';

export function registerPersonalTodoRoutes(
  app: FastifyInstance,
  options: {
    service: PersonalTodos;
    invocation?: (
      request: FastifyRequest
    ) => import('@keeco/plugins/builtin/personal-todos').ApplicationInvocation | null;
    subjectId: (request: FastifyRequest) => string | undefined;
  }
) {
  const service = (request: FastifyRequest) =>
    options.invocation
      ? options.service.forInvocation(options.invocation(request)!)
      : options.service;
  const handle =
    (action: (subjectId: string, request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      const subjectId = options.subjectId(request);
      if (!subjectId)
        return reply
          .code(401)
          .send({ error: { code: 'authentication_required', message: '请先登录。' } });
      try {
        if (options.invocation && !options.invocation(request))
          return reply.code(403).send({
            error: { code: 'todos_invocation_required', message: '待办调用缺少受信主体。' }
          });
        return await action(subjectId, request);
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'todo_invalid', message: '请输入有效的待办内容。' } });
        if (error instanceof TodoError)
          return reply
            .code(error.status)
            .send({ error: { code: 'todo_conflict', message: error.message } });
        if (
          error instanceof Error &&
          'statusCode' in error &&
          ('todoPublicMessage' in error || 'applicationPublicMessage' in error)
        )
          return reply.code(Number(error.statusCode)).send({
            error: {
              code: 'todos_access_denied',
              message:
                'todoPublicMessage' in error
                  ? error.todoPublicMessage
                  : error.applicationPublicMessage
            }
          });
        throw error;
      }
    };
  app.get(
    '/api/v1/personal-todos',
    handle((subjectId, request) => {
      const query = z
        .strictObject({ cursor: z.string().refine(isEntityId).optional() })
        .parse(request.query);
      return service(request).list(subjectId, query.cursor);
    })
  );
  app.post(
    '/api/v1/personal-todos',
    handle(async (subjectId, request) => ({
      todo: await service(request).create(subjectId, personalTodoCreateSchema.parse(request.body))
    }))
  );
  app.post(
    '/api/v1/personal-todos/:id',
    handle(async (subjectId, request) => {
      const { id } = z.object({ id: z.string().refine(isEntityId) }).parse(request.params);
      return {
        todo: await service(request).update(
          subjectId,
          id,
          personalTodoUpdateSchema.parse(request.body)
        )
      };
    })
  );
}
