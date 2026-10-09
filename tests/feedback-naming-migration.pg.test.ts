import { existsSync } from 'node:fs';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { migrate } from '@keeco/storage';
import { fixture, scope } from './helpers/session-question-fixture.js';
import { feedbackTable } from '../apps/api/src/feedback-store.js';
import { registerResidualRoutes } from '../apps/api/src/residual.js';
import { registerSessionFeedbackRoutes } from '../apps/api/src/session-feedback.js';

const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;
suite('feedback naming cutover (isolated PostgreSQL)', () => {
  it('preserves relation identity and every stored field, then reads and updates the same reply feedback', async () => {
    const h = await fixture(true, 'owner', 'root', '0216');
    const pool = h.pool!;
    const app = Fastify();
    const resolveActor = () => ({ tenantId: scope.tenantId, userId: 'owner' });
    registerResidualRoutes(app, { pool, resolveActor, authorize: async () => true });
    registerSessionFeedbackRoutes(app, { pool, store: h.store, resolveActor });
    try {
      const itemId = newEntityId();
      await h.store.foldItemEvent(scope, h.sessionId, {
        itemId,
        kind: 'agent_message',
        parentItemId: null,
        audience: 'members',
        throughSeq: 2,
        payload: { text: '回答', sourceInputSeq: 1 },
        now: h.now()
      });
      const replyUrl = `/api/v1/sessions/${h.sessionId}/items/${itemId}/feedback`;
      const feedback = { rating: 'up', reasons: ['解决了我的问题'], details: '保留原始详情' };
      const saved = await app.inject({ method: 'POST', url: replyUrl, payload: feedback });
      expect(saved.statusCode).toBe(200);
      const savedId = saved.json().feedback.id;
      for (const url of ['/api/self/v1/feedback', '/api/self/v1/aaas/requests']) {
        const response = await app.inject({
          method: 'POST',
          url,
          payload: {
            title: '建议',
            description: '保留需求与联系方式',
            source: 'app-platform-feedback',
            contactEmail: 'example@example.test'
          }
        });
        expect(response.statusCode).toBe(201);
        if (url.endsWith('/requests')) expect(response.headers.deprecation).toBe('true');
      }
      await pool.query("UPDATE aaas_agent_requests SET status='triaged' WHERE id=$1", [savedId]);
      const before = (await pool.query('SELECT * FROM aaas_agent_requests ORDER BY id')).rows;
      const oid = (await pool.query("SELECT 'aaas_agent_requests'::regclass::oid AS oid")).rows[0]
        .oid;
      expect(await feedbackTable(pool)).toBe('aaas_agent_requests');
      const schema = (await pool.query('SELECT current_schema() AS name')).rows[0].name;
      expect(await migrate(pool, 'migrations', schema)).toEqual(['0217_feedback_records.sql']);
      expect(await feedbackTable(pool)).toBe('feedback_records');
      expect(
        (await pool.query("SELECT 'feedback_records'::regclass::oid AS oid")).rows[0].oid
      ).toBe(oid);
      expect((await pool.query('SELECT * FROM feedback_records ORDER BY id')).rows).toEqual(before);
      expect(
        (await pool.query("SELECT to_regclass('aaas_agent_requests') AS old")).rows[0].old
      ).toBeNull();
      expect(
        (
          await pool.query(
            "SELECT conname FROM pg_constraint WHERE conrelid='feedback_records'::regclass"
          )
        ).rows
          .map((row) => row.conname)
          .sort()
      ).toEqual(['feedback_records_pkey', 'feedback_records_status_check']);
      expect((await app.inject(replyUrl)).json().feedback).toMatchObject({
        ...feedback,
        id: savedId
      });
      const updated = await app.inject({
        method: 'POST',
        url: replyUrl,
        payload: { rating: 'down', reasons: ['代码/输出有误'], details: '更新详情' }
      });
      expect(updated.json().feedback.id).toBe(savedId);
      expect(
        (
          await pool.query('SELECT status, description FROM feedback_records WHERE id=$1', [
            savedId
          ])
        ).rows[0]
      ).toEqual({
        status: 'triaged',
        description: JSON.stringify({
          rating: 'down',
          reasons: ['代码/输出有误'],
          details: '更新详情'
        })
      });
      for (const url of ['/api/self/v1/feedback', '/api/self/v1/aaas/requests']) {
        expect(
          (
            await app.inject({
              method: 'POST',
              url,
              payload: { title: '迁移后反馈', description: '正常入库' }
            })
          ).statusCode
        ).toBe(201);
      }
      expect((await pool.query('SELECT count(*) FROM feedback_records')).rows[0].count).toBe('5');
    } finally {
      await app.close();
    }
  });
});
