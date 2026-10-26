import type { Pool, PoolClient } from 'pg';
import { pgCoordinatedTransaction } from '@keeco/storage';
import type { SessionMeeting } from '@keeco/contracts';
import { publicMeeting, type MeetingStore, type MeetingResearchDelivery } from './store.js';

/** Host migrations own the schema. Session-scoped transactions work across API processes. */
export function createPgMeetingStore(pool: Pool): MeetingStore {
  const from = (db: Pool | PoolClient): MeetingStore => ({
    async coordinate(id, action) {
      return pgCoordinatedTransaction(pool, `meeting:${id}`, async (client) => {
        // Calls time out after 120 s. A longer durable lease also covers crashed workers;
        // another API boot never invalidates a live worker's recording or analysis.
        await client.query(
          "UPDATE session_meeting_calls SET status='interrupted',finished_at=now() WHERE session_id=$1 AND status='running' AND created_at < now() - interval '150 seconds'",
          [id]
        );
        await client.query(
          `UPDATE session_meetings SET body=jsonb_set(jsonb_set(body,'{analysis}','"failed"'),'{error}',to_jsonb('上次整理被中断，可以重新整理。'::text))
          WHERE session_id=$1 AND body->>'analysis'='running' AND NOT (body ? 'task') AND NOT EXISTS (
            SELECT 1 FROM session_meeting_calls WHERE session_id=$1 AND status='running')`,
          [id]
        );
        const value = await action(from(client));
        return value;
      });
    },
    async read(id) {
      const row = (
        await db.query<{ account_id: string; body: SessionMeeting }>(
          'SELECT account_id,body FROM session_meetings WHERE session_id=$1',
          [id]
        )
      ).rows[0];
      return row ? { accountId: row.account_id, meeting: publicMeeting(row.body) } : null;
    },
    async save(accountId, record, delivery) {
      await db.query(
        "INSERT INTO session_meetings(session_id,account_id,body) VALUES($1,$2,$3::jsonb) ON CONFLICT(session_id) DO UPDATE SET body=CASE WHEN excluded.body ? '_researchDelivery' THEN excluded.body ELSE excluded.body || jsonb_build_object('_researchDelivery',session_meetings.body->'_researchDelivery') END WHERE session_meetings.account_id=excluded.account_id",
        [
          record.sessionId,
          accountId,
          JSON.stringify({
            ...record,
            ...(delivery !== undefined ? { _researchDelivery: delivery } : {})
          })
        ]
      );
    },
    async list(accountId, after, limit) {
      const rows = await db.query<{ body: SessionMeeting }>(
        "SELECT body FROM session_meetings WHERE account_id=$1 AND ($2::text IS NULL OR session_id<$2::text) AND body->'research'->>'enabled'='true' ORDER BY session_id DESC LIMIT $3",
        [accountId, after ?? null, limit]
      );
      return rows.rows.map((row) => publicMeeting(row.body));
    },
    async pendingResearch(now, limit) {
      const rows = await db.query<{ session_id: string }>(
        `SELECT session_id FROM session_meetings
        WHERE body->'research'->>'enabled'='true' AND body->>'finalized'='true'
          AND body->>'status'='ended' AND jsonb_array_length(body->'digest'->'questions')>0
          AND body->'_researchDelivery'->>'nextAttemptAt'<=$1
          AND (body->'research'->'task'->>'inputId' IS NULL
            OR body->'research'->'task'->'basis'->>'revision' IS DISTINCT FROM body->>'revision'
            OR body->'research'->'task'->'basis'->>'epoch' IS DISTINCT FROM body->'research'->>'epoch')
        ORDER BY body->'_researchDelivery'->>'nextAttemptAt',session_id LIMIT $2`,
        [now, limit]
      );
      return rows.rows.map((row) => row.session_id);
    },
    async delivery(id) {
      const rows = await db.query<{ delivery: MeetingResearchDelivery | null }>(
        "SELECT body->'_researchDelivery' AS delivery FROM session_meetings WHERE session_id=$1",
        [id]
      );
      return rows.rows[0]?.delivery ?? null;
    },
    async saveDelivery(id, delivery) {
      await db.query(
        "UPDATE session_meetings SET body=jsonb_set(body,'{_researchDelivery}',$2::jsonb) WHERE session_id=$1",
        [id, JSON.stringify(delivery)]
      );
    }
  });
  return from(pool);
}
