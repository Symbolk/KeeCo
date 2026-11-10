import { requestAccountTodos } from '@keeco/plugins/builtin/personal-todos/remote';
import { mobileAccountTodoSchema } from '@keeco/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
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
      const ownerId = deps.actor(request)?.ownerId;
      if (!ownerId) return reply.code(401).send();
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send();
      const parsed = z
        .strictObject({
          connectionId: z.string().min(1).max(200),
          input: z.record(z.string(), z.unknown()).default({})
        })
        .safeParse(request.body);
      if (!parsed.success)
        return reply
          .code(400)
          .send({ error: { code: 'invalid_resource_request', message: '资源请求格式无效。' } });
      const connection = (await deps.links.list(ownerId)).find(
        (item) => item.id === parsed.data.connectionId
      );
      const unavailable = () =>
        reply.code(403).send({
          error: {
            code: 'device_access_revoked',
            message: '此设备的远端授权已停止，请在 Web 重新授权。本机使用不受影响。'
          }
        });
      if (!connection || connection.state !== 'connected') return unavailable();
      const credential = await deps.credentials.outboundCredentialOf(connection.targetScope);
      if (credential?.kind !== 'ok') return unavailable();
      try {
        const response = await (deps.fetchImpl ?? fetch)(
          `${connection.baseUrl}/api/v1/device-resources/${action}`,
          {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(action === 'model' ? 120_000 : 30_000),
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${credential.deviceKey}`
            },
            body: JSON.stringify(parsed.data.input)
          }
        );
        if (response.status === 401) {
          await deps.links.finish(connection);
          return unavailable();
        }
        if (response.status === 404)
          return reply.code(503).send({
            error: {
              code: 'resource_service_unavailable',
              message: '此服务尚未开放设备资源使用，请联系服务维护者更新。'
            }
          });
        const text = await response.text();
        if (Buffer.byteLength(text) > 2_000_000) throw new Error('resource_response_too_large');
        const body: unknown = JSON.parse(text);
        // Re-read local authority after a long request. Revocation never restores a result path.
        if (
          !(await deps.links.list(ownerId)).some(
            (item) =>
              item.id === connection.id &&
              item.deviceId === connection.deviceId &&
              item.state === 'connected'
          )
        )
          return unavailable();
        if (response.status >= 500)
          return reply.code(503).send({
            error: {
              code: 'resource_execution_unavailable',
              message:
                action === 'catalog' || action === 'summary' || action === 'result'
                  ? '暂时无法读取企业资源，请稍后刷新。'
                  : '所选企业资源暂未完成请求，请先核对用量或任务记录。不会自动改用其他模型。'
            }
          });
        return reply.code(response.status).send(body);
      } catch {
        return reply.code(503).send({
          error: {
            code: 'resource_service_unavailable',
            message:
              action === 'catalog' || action === 'summary' || action === 'result'
                ? '暂时无法读取远端资源，请稍后重试。'
                : '暂未收到执行结果，请先查看用量或任务记录，避免重复提交。'
          }
        });
      }
    });
  }
}
