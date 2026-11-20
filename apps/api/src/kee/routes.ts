import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { KeeStore } from './store.js';
import type { LocalActor } from '../app-core.js';

export function registerKeeWorkspace(
  app: FastifyInstance,
  store: KeeStore,
  canRead: (actor: LocalActor, sessionId: string) => Promise<boolean>
) {
  app.get('/api/v1/kee/identity', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const actor = request.localActor;
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    const source = await store.homeSource(actor.ownerId);
    return {
      id: source?.identity.split('.')[0] ?? (await store.identity(actor)),
      kind: 'agent',
      displayName: 'Kee',
      linked: !!source
    };
  });
  app.get('/api/v1/kee/home', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const actor = request.localActor;
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    const source = await store.homeSource(actor.ownerId);
    if (source)
      return { source, events: [], activity: [], subjectId: source.identity.split('.')[0] };
    return store.withRead(actor, async () => {
      const events = await store.list(actor, undefined, true);
      return {
        events,
        subjectId: await store.identity(actor),
        activity: await store.activity(actor, events)
      };
    });
  });
  app.get<{ Querystring: { sessionId?: string } }>('/api/v1/kee/events', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const actor = request.localActor;
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    const { sessionId } = request.query;
    if (
      sessionId !== undefined &&
      (typeof sessionId !== 'string' || !sessionId || !(await canRead(actor, sessionId)))
    )
      return reply.code(404).send({ error: { code: 'session_not_found' } });
    if (await store.homeSource(actor.ownerId)) return { events: [] };
    return store.withRead(actor, async () => ({ events: await store.list(actor, sessionId) }));
  });
  app.post<{ Params: { id: string } }>(
    '/api/v1/kee/events/:id/attention',
    async (request, reply) => {
      const actor = request.localActor;
      if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
      if (await store.homeSource(actor.ownerId))
        return reply.code(409).send({ error: { message: '请在已连接的 Kee 会话中修改。' } });
      const input = z
        .strictObject({
          expectedRevision: z
            .union([z.uuidv7(), z.templateLiteral(['stopped:', z.uuidv7()])])
            .nullable(),
          guidance: z.string().trim().max(300).nullable(),
          observationMode: z.enum(['self', 'represent-owner']).optional()
        })
        .safeParse(request.body);
      if (!input.success)
        return reply
          .code(400)
          .send({ error: { code: 'invalid_attention', message: '关注条件最多 300 字。' } });
      if (
        !(await store.withRead(actor, () =>
          store.setAttention(
            actor,
            request.params.id,
            input.data.expectedRevision,
            input.data.guidance,
            input.data.observationMode
          )
        ))
      )
        return reply.code(409).send({
          error: {
            code: 'kee_attention_changed',
            message: '请刷新并核对关注条件及所选身份能否读取这项决定。'
          }
        });
      return { saved: true };
    }
  );
  app.post<{ Params: { id: string } }>('/api/v1/kee/events/:id/method', async (request, reply) => {
    const actor = request.localActor;
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    if (await store.homeSource(actor.ownerId))
      return reply.code(409).send({ error: { message: '请在来源设备修改。' } });
    const input = z
      .strictObject({ expectedRevision: z.uuidv7(), guidance: z.string().trim().min(1).max(300) })
      .safeParse(request.body);
    if (!input.success)
      return reply.code(400).send({
        error: { code: 'invalid_method', message: '请写下具体的核对方法，最多 300 字。' }
      });
    if (
      !(await store.withRead(actor, () =>
        store.adoptMethod(
          actor,
          request.params.id,
          input.data.expectedRevision,
          input.data.guidance
        )
      ))
    )
      return reply.code(409).send({
        error: {
          code: 'kee_method_changed',
          message: '依据或关注条件已变化，请重新查看这次重审。'
        }
      });
    return { saved: true };
  });
  app.post<{ Params: { id: string } }>('/api/v1/kee/events/:id/retry', async (request, reply) => {
    const actor = request.localActor;
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    if (!(await store.withRead(actor, () => store.retry(actor, request.params.id))))
      return reply.code(409).send({
        error: { code: 'kee_source_unavailable', message: '出处或核对状态已变化，请刷新。' }
      });
    return { status: 'pending' };
  });
}
