import type { Pool, PoolClient } from 'pg';
import type { SessionMeeting } from '@keeco/contracts';
import type { MeetingStore } from './store.js';

/** Host migrations own the schema. Session-scoped transactions work across API processes. */
export function createPgMeetingStore(pool: Pool): MeetingStore {
  const from = (db: Pool | PoolClient): MeetingStore => ({
    async coordinate(id, action) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          `meeting:${id}`
        ]);
        // Calls time out after 120 s. A longer durable lease also covers crashed workers;
        // another API boot never invalidates a live worker's recording or analysis.
        await client.query(
          "UPDATE session_meeting_calls SET status='interrupted',finished_at=now() WHERE session_id=$1 AND status='running' AND created_at < now() - interval '150 seconds'",
          [id]
        );
        await client.query(
          `UPDATE session_meetings SET body=jsonb_set(jsonb_set(body,'{analysis}','"failed"'),'{error}',to_jsonb('上次整理被中断，可以重新整理。'::text))
          WHERE session_id=$1 AND body->>'analysis'='running' AND NOT EXISTS (
            SELECT 1 FROM session_meeting_calls WHERE session_id=$1 AND status='running')`,
          [id]
        );
        const value = await action(from(client));
        await client.query('COMMIT');
        return value;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async read(id) {
      const row = (
        await db.query<{ account_id: string; body: SessionMeeting }>(
          'SELECT account_id,body FROM session_meetings WHERE session_id=$1',
          [id]
        )
      ).rows[0];
      return row ? { accountId: row.account_id, meeting: row.body } : null;
    },
    async save(accountId, record) {
      await db.query(
        'INSERT INTO session_meetings(session_id,account_id,body) VALUES($1,$2,$3::jsonb) ON CONFLICT(session_id) DO UPDATE SET body=excluded.body WHERE session_meetings.account_id=excluded.account_id',
        [record.sessionId, accountId, JSON.stringify(record)]
      );
    },
    async startCall(call) {
      await db.query(
        "INSERT INTO session_meeting_calls(id,session_id,account_id,model_id,through_position,final,status) VALUES($1,$2,$3,$4,$5,$6,'running')",
        [call.id, call.sessionId, call.accountId, call.modelId, call.through, call.final]
      );
    },
    async finishCall(id, status, fingerprint, usage) {
      return (
        ((
          await db.query(
            "UPDATE session_meeting_calls SET status=$2,model_fingerprint=$3,usage=$4::jsonb,finished_at=now() WHERE id=$1 AND status='running'",
            [id, status, fingerprint ?? null, usage === undefined ? null : JSON.stringify(usage)]
          )
        ).rowCount ?? 0) > 0
      );
    },
    async hasRunningCall(id) {
      return (
        (
          await db.query(
            "SELECT id FROM session_meeting_calls WHERE session_id=$1 AND status='running'",
            [id]
          )
        ).rows.length > 0
      );
    }
  });
  return from(pool);
}
