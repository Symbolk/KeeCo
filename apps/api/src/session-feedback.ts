import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import { feedbackTable } from './feedback-store.js';
import { replyFeedbackSchema, type ReplyFeedbackView } from '@keeco/contracts';
import {
  contentSourceInputSeq,
  contentVisible,
  readingPositionOf,
  type SessionProjectionStore,
  type SessionStore
} from '@keeco/plugins/builtin/sessions';

/** Reserved by the authenticated reply endpoint. */
export const REPLY_FEEDBACK_SOURCE = 'session-reply-feedback/v1';
interface FeedbackRow {
  id: string;
  description: string;
  updatedAt: Date;
}
const viewOf = (row: FeedbackRow): ReplyFeedbackView => ({
  ...replyFeedbackSchema.parse(JSON.parse(row.description)),
  id: row.id,
  updatedAt: row.updatedAt.toISOString()
});
// Reference key only; the authoritative session and item IDs remain unchanged.
const referenceKey = (value: { sessionId: string; itemId: string }) =>
  JSON.stringify([value.sessionId, value.itemId]);
const readSql = (table: Awaited<ReturnType<typeof feedbackTable>>) =>
  `SELECT id, description, updated_at AS "updatedAt" FROM ${table} WHERE tenant_id=$1 AND user_id=$2 AND source=$3 AND title=$4 ORDER BY created_at DESC LIMIT 1`;

export function registerSessionFeedbackRoutes(
  app: FastifyInstance,
  options: {
    pool: Pool;
    store: SessionStore & SessionProjectionStore;
    resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
  }
) {
  const authorize = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = options.resolveActor(request);
    if (!actor) {
      reply.code(401).send({ error: { code: 'AUTHENTICATION_REQUIRED', message: '请先登录。' } });
      return null;
    }
    const { sessionId, itemId } = request.params as { sessionId: string; itemId: string };
    const scope = { tenantId: actor.tenantId };
    const session = await options.store.getSession(scope, sessionId);
    const position =
      session && session.lifecycle !== 'tombstoned'
        ? readingPositionOf(
            session,
            await options.store.listMemberships(scope, sessionId),
            'human',
            actor.userId
          )
        : null;
    const item = position
      ? (await options.store.listItems(scope, sessionId, { itemIds: [itemId], limit: 1 }))[0]
      : undefined;
    if (
      !position ||
      !item ||
      item.kind !== 'agent_message' ||
      !contentVisible(position, item.audience, contentSourceInputSeq(item.payload))
    ) {
      reply
        .code(404)
        .send({ error: { code: 'reply_not_found', message: '回复不存在或无权访问。' } });
      return null;
    }
    return { ...actor, sessionId, itemId };
  };
  const path = '/api/v1/sessions/:sessionId/items/:itemId/feedback';
  app.get(path, async (request, reply) => {
    const value = await authorize(request, reply);
    if (!value) return reply;
    const table = await feedbackTable(options.pool);
    const result = await options.pool.query<FeedbackRow>(readSql(table), [
      value.tenantId,
      value.userId,
      REPLY_FEEDBACK_SOURCE,
      referenceKey(value)
    ]);
    return { feedback: result.rows[0] ? viewOf(result.rows[0]) : null };
  });
  app.post(path, async (request, reply) => {
    const value = await authorize(request, reply);
    if (!value) return reply;
    const parsed = replyFeedbackSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: {
          code: 'invalid_request',
          message: '请选择反馈原因或填写详情（最多 4000 字）。'
        }
      });
    // Reuse the product-feedback owner. Serialize retries and concurrent tabs
    // across API processes, without introducing another feedback database.
    const table = await feedbackTable(options.pool);
    const client = await options.pool.connect();
    try {
      await client.query('BEGIN');
      const key = [value.tenantId, value.userId, REPLY_FEEDBACK_SOURCE, referenceKey(value)];
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        JSON.stringify(key)
      ]);
      const existing = (await client.query<FeedbackRow>(readSql(table), key)).rows[0];
      const description = JSON.stringify(parsed.data);
      const result = existing
        ? await client.query<FeedbackRow>(
            `UPDATE ${table} SET description=$2, category=$3, updated_at=now() WHERE id=$1 RETURNING id, description, updated_at AS "updatedAt"`,
            [existing.id, description, parsed.data.rating]
          )
        : await client.query<FeedbackRow>(
            `INSERT INTO ${table} (id, tenant_id, user_id, source, title, description, category) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, description, updated_at AS "updatedAt"`,
            [newEntityId(), ...key, description, parsed.data.rating]
          );
      await client.query('COMMIT');
      return { feedback: viewOf(result.rows[0]!) };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}
