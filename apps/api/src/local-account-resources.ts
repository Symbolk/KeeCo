import { requestAccountTodos } from '@keeco/plugins/todos/remote';
import { requestAccountResource } from '@keeco/plugins/enterprise-link/flow';
import { accountResourceRequestSchema, mobileAccountTodoSchema } from '@keeco/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { OutboundCredentialPort, SqliteAccountConnections } from '@keeco/identity';

/** The trusted local host owns the remote address and credential. The UI can
 * select only an existing connection and an explicitly supported resource-use operation. */
export function registerLocalAccountResources(
  app: FastifyInstance,
  deps: {
    links: SqliteAccountConnections;
    credentials: OutboundCredentialPort;
    actor(request: FastifyRequest): { ownerId?: string } | null;
    fetchImpl?: typeof fetch;
  }
) {
  app.post('/api/v1/account/resources/todos', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    if (request.headers.origin !== `${request.protocol}://${request.host}`)
      return reply.code(403).send();
    const body = mobileAccountTodoSchema.safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({ error: { code: 'todo_invalid', message: '待办请求无效。' } });
    const result = await requestAccountTodos(
      { ...deps, owner: async () => deps.actor(request)?.ownerId ?? null },
      body.data
    );
    if (
      result &&
      typeof result === 'object' &&
      'ok' in result &&
      result.ok === false &&
      'status' in result
    )
      return reply.code(Number(result.status)).send({ error: result });
    return result;
  });
  // The coverage ledger discovers the individual HTTP routes from this list.
  for (const action of [
    'catalog',
    'summary',
    'model',
    'agent',
    'result',
    'cancel',
    'approval'
  ] as const) {
    app.post(`/api/v1/account/resources/${action}`, async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const owner = async () => deps.actor(request)?.ownerId ?? null;
      if (!(await owner())) return reply.code(401).send();
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send();
      const parsed = accountResourceRequestSchema.safeParse(request.body);
      if (!parsed.success)
        return reply
          .code(400)
          .send({ error: { code: 'invalid_resource_request', message: '资源请求格式无效。' } });
      const result = await requestAccountResource({ ...deps, owner }, { action, ...parsed.data });
      return reply.code(result.status).send(result.body);
    });
  }
}
