import type { Pool, PoolClient } from 'pg';
import { pgCoordinatedTransaction } from '@keeco/storage';
import type { SessionMeeting } from '@keeco/contracts';
import { publicMeeting, type MeetingStore, type MeetingResearchDelivery } from './store.js';
import { splitMeetingParts } from './parts.js';

/** Host migrations own the schema. Session-scoped transactions work across API processes. */
export function createPgMeetingStore(pool: Pool): MeetingStore {
  const from = (db: Pool | PoolClient): MeetingStore => {
    const hydrate = async (body: SessionMeeting, history = true): Promise<SessionMeeting> => {
      const sources = await db.query<{ body: SessionMeeting['sources'][number] }>(
        'SELECT body FROM session_meeting_sources WHERE session_id=$1 ORDER BY position',
        [body.sessionId]
      );
      const revisions = history
        ? await db.query<{ body: NonNullable<SessionMeeting['revisions']>[number] }>(
            'SELECT body FROM session_meeting_revisions WHERE session_id=$1 ORDER BY revision',
            [body.sessionId]
          )
        : { rows: [] };
      return publicMeeting({
        ...body,
        sources: sources.rows.map((row) => row.body),
        revisions: revisions.rows.map((row) => row.body)
      });
    };
    return {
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
      async read(id, options) {
        const row = (
          await db.query<{ account_id: string; body: SessionMeeting }>(
            'SELECT account_id,body FROM session_meetings WHERE session_id=$1',
            [id]
          )
        ).rows[0];
        return row
          ? {
              accountId: row.account_id,
              meeting: await hydrate(row.body, options?.history !== false)
            }
          : null;
      },
      async revisionForCall(id, runId, callId) {
        const row = (
          await db.query<{ body: NonNullable<SessionMeeting['revisions']>[number] }>(
            "SELECT body FROM session_meeting_revisions WHERE session_id=$1 AND body->>'runId'=$2 AND body->>'callId'=$3 LIMIT 1",
            [id, runId, callId]
          )
        ).rows[0];
        return row?.body ?? null;
      },
      async save(accountId, record, delivery) {
        if (db === pool)
          return pgCoordinatedTransaction(pool, `meeting:${record.sessionId}`, (client) =>
            from(client).save(accountId, record, delivery)
          );
        const counts = (
          await db.query<{ sources: number; revision: number; current_revision: number | null }>(
            `SELECT
        (SELECT COALESCE(MAX(position),0) FROM session_meeting_sources WHERE session_id=$1) AS sources,
        (SELECT COALESCE(MAX(revision),0) FROM session_meeting_revisions WHERE session_id=$1) AS revision,
        (SELECT (body->>'revision')::integer FROM session_meetings WHERE session_id=$1) AS current_revision`,
            [record.sessionId]
          )
        ).rows[0]!;
        const parts = splitMeetingParts(
          record,
          Number(counts.sources),
          Number(counts.revision),
          Number(counts.current_revision ?? 0)
        );
        const saved = await db.query(
          "INSERT INTO session_meetings(session_id,account_id,body) VALUES($1,$2,$3::jsonb) ON CONFLICT(session_id) DO UPDATE SET body=CASE WHEN excluded.body ? '_researchDelivery' THEN excluded.body ELSE excluded.body || jsonb_build_object('_researchDelivery',session_meetings.body->'_researchDelivery') END WHERE session_meetings.account_id=excluded.account_id RETURNING session_id",
          [
            record.sessionId,
            accountId,
            JSON.stringify({
              ...parts.body,
              ...(delivery !== undefined ? { _researchDelivery: delivery } : {})
            })
          ]
        );
        if (saved.rowCount !== 1) throw new Error('meeting_owner_mismatch');
        for (const source of parts.sources)
          await db.query(
            'INSERT INTO session_meeting_sources(session_id,position,body) VALUES($1,$2,$3::jsonb)',
            [record.sessionId, source.position, JSON.stringify(source)]
          );
        for (const revision of parts.revisions)
          await db.query(
            'INSERT INTO session_meeting_revisions(session_id,revision,body) VALUES($1,$2,$3::jsonb)',
            [record.sessionId, revision.revision, JSON.stringify(revision)]
          );
      },
      async list(accountId, after, limit, all = false, time = {}) {
        const rows = await db.query<{ body: SessionMeeting }>(
          "SELECT body FROM session_meetings WHERE account_id=$1 AND ($2::text IS NULL OR session_id<$2::text) AND ($4::boolean OR body->'research'->>'enabled'='true') AND ($5::text IS NULL OR body->>'createdAt'>=$5::text) AND ($6::text IS NULL OR body->>'createdAt'<$6::text) ORDER BY session_id DESC LIMIT $3",
          [accountId, after ?? null, limit, all, time.from ?? null, time.until ?? null]
        );
        return Promise.all(rows.rows.map((row) => hydrate(row.body, false)));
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
    };
  };
  return from(pool);
}
