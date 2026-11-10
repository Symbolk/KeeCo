import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isEntityId } from '@keeco/ids';
import {
  accountTodoCommandSchema,
  personalTodoCreateSchema,
  meetingActionSelectionSchema,
  emptyTodoDetails,
  internalTodoCreateSchema,
  personalTodoUpdateSchema,
  personalTodoRemoveSchema
} from '@keeco/contracts';
import { PersonalTodos, TodoError } from '@keeco/plugins/builtin/personal-todos';
import { z } from 'zod';
export { PersonalTodos } from '@keeco/plugins/builtin/personal-todos';

type TodoOperation = z.infer<typeof accountTodoCommandSchema>['action'];

export function todoCommandPermissions(
  operation: TodoOperation,
  body?: unknown
): readonly string[] {
  switch (operation) {
    case 'create':
      return body &&
        typeof body === 'object' &&
        'members' in body &&
        Array.isArray(body.members) &&
        body.members.length
        ? ['todos.create', 'todos.update']
        : ['todos.create'];
    case 'update':
    case 'share':
      return ['todos.update'];
    case 'delete':
      return ['todos.delete'];
    case 'notifications':
      return ['todos.read', 'notifications.read'];
    case 'notification-read':
      return ['todos.read', 'notifications.markRead'];
    case 'list':
    case 'get':
    case 'people':
    case 'capabilities':
      return ['todos.read'];
  }
}

export function registerPersonalTodoRoutes(
  app: FastifyInstance,
  options: {
    service: PersonalTodos;
    shared?: import('@keeco/plugins/builtin/personal-todos').InternalTodos;
    reminders?: boolean;
    withMeetingAction?: ReturnType<
      typeof import('./session-meetings.js').mountSessionMeetings
    >['withAction'];
    withPolicy?: <T>(
      request: FastifyRequest,
      capabilities: readonly string[],
      action: () => Promise<T>
    ) => Promise<T>;
    invocation?: (
      request: FastifyRequest
    ) => import('@keeco/plugins/builtin/personal-todos').ApplicationInvocation | null;
    subjectId: (request: FastifyRequest) => string | undefined;
  }
) {
  const service = (request: FastifyRequest) =>
    options.shared ??
    (options.invocation
      ? options.service.forInvocation(options.invocation(request)!)
      : options.service);
  const handle =
    (
      operation: TodoOperation,
      action: (subjectId: string, request: FastifyRequest) => Promise<unknown>
    ) =>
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
        const invoke = () => action(subjectId, request);
        if (options.shared && !options.withPolicy)
          throw Object.assign(new Error('todos_policy_unavailable'), {
            statusCode: 503,
            todoPublicMessage: '待办权限服务不可用。'
          });
        return options.withPolicy
          ? await options.withPolicy(
              request,
              todoCommandPermissions(operation, request.body),
              invoke
            )
          : await invoke();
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
    handle('list', (subjectId, request) => {
      const query = z
        .strictObject({ cursor: z.string().refine(isEntityId).optional() })
        .parse(request.query);
      return service(request).list(subjectId, query.cursor);
    })
  );
  app.post(
    '/api/v1/personal-todos',
    handle('create', async (subjectId, request) => {
      const body = request.body;
      if (body && typeof body === 'object' && 'fromMeeting' in body) {
        const { fromMeeting } = z
          .strictObject({ fromMeeting: meetingActionSelectionSchema })
          .parse(body);
        if (!options.withMeetingAction) throw new TodoError(503, '会议服务暂不可用。');
        const todo = await options.withMeetingAction(
          request,
          subjectId,
          fromMeeting,
          (point, origin) => {
            const { sessionId, meetingId, revision, index } = fromMeeting;
            return service(request).create(
              subjectId,
              {
                commandKey: `meeting-action:${meetingId}:${origin.revision}:${origin.index}`,
                title: point.text
                  .trim()
                  .slice(0, 500)
                  .replace(/[\uD800-\uDBFF]$/, ''),
                details: {
                  ...emptyTodoDetails(),
                  description: [
                    point.text,
                    point.owner && `会议负责人：${point.owner}`,
                    point.due && `会议期限：${point.due}`,
                    `转写：${point.sources.join('、')}`
                  ]
                    .filter(Boolean)
                    .join('\n'),
                  links: [
                    {
                      kind: 'session',
                      target: sessionId,
                      label: '原会议记录'
                    }
                  ]
                }
              },
              {
                sessionId,
                meetingId,
                revision,
                index,
                originRevision: origin.revision,
                originIndex: origin.index
              }
            );
          }
        );
        return { todo };
      }
      return {
        todo: options.shared
          ? await options.shared.create(subjectId, internalTodoCreateSchema.parse(body))
          : await service(request).create(subjectId, personalTodoCreateSchema.parse(body))
      };
    })
  );
  app.get(
    '/api/v1/personal-todos/capabilities',
    handle('capabilities', async (subjectId, request) => {
      await service(request).list(subjectId);
      return {
        reminders: options.reminders ? 'in-app' : 'unavailable',
        systemReminders: false,
        assignment: Boolean(options.shared),
        externalTasks: false
      };
    })
  );
  app.get(
    '/api/v1/personal-todos/links/:kind/:target',
    handle('get', async (subjectId, request) => {
      const { kind, target } = z
        .object({
          kind: z.enum(['calendar', 'session', 'document', 'attachment']),
          target: z.string().refine(isEntityId)
        })
        .parse(request.params);
      return service(request).linked(subjectId, kind, target);
    })
  );
  if (options.shared) {
    app.get(
      '/api/v1/personal-todos/people',
      handle('people', async (subjectId, request) => {
        const p = z
          .strictObject({
            query: z.string().max(200).default(''),
            accountId: z.string().refine(isEntityId).optional()
          })
          .parse(request.query);
        return options.shared!.people(subjectId, p.query, p.accountId);
      })
    );
    app.post(
      '/api/v1/personal-todos/:id/share',
      handle('share', async (subjectId, request) => {
        const { id } = z.object({ id: z.string().refine(isEntityId) }).parse(request.params);
        return { todo: await options.shared!.share(subjectId, id, request.body) };
      })
    );
  }
  app.get(
    '/api/v1/personal-todos/:id',
    handle('get', async (subjectId, request) => {
      const { id } = z.object({ id: z.string().refine(isEntityId) }).parse(request.params);
      return { todo: await service(request).get(subjectId, id) };
    })
  );
  app.post(
    '/api/v1/personal-todos/:id/delete',
    handle('delete', async (subjectId, request) => {
      const { id } = z.object({ id: z.string().refine(isEntityId) }).parse(request.params);
      const body = personalTodoRemoveSchema.parse(request.body);
      return service(request).remove(subjectId, id, body.expectedRevision);
    })
  );
  app.post(
    '/api/v1/personal-todos/:id',
    handle('update', async (subjectId, request) => {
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
