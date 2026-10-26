import type { SqliteDatabase } from '@keeco/storage/local';
import type { SessionMeeting } from '@keeco/contracts';
import { publicMeeting, type MeetingStore, type MeetingResearchDelivery } from './store.js';

export type MeetingSqliteDatabase = Pick<SqliteDatabase, 'query' | 'migrate' | 'coordinate'>;

export async function createSqliteMeetingStore(db: MeetingSqliteDatabase): Promise<MeetingStore> {
  const version = Number(
    (
      await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
        'session-meetings'
      ])
    ).rows[0]?.['version'] ?? 0
  );
  if (version < 2)
    await db.migrate('session-meetings', 1, [
      {
        sql: `CREATE TABLE session_meetings (
    session_id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES identity_accounts(id), body TEXT NOT NULL
  )`
      }
    ]);
  await db.migrate('session-meetings', 2, [
    {
      sql: `CREATE TABLE session_meeting_calls (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL, account_id TEXT NOT NULL,
    model_id TEXT NOT NULL, through_position INTEGER NOT NULL, final INTEGER NOT NULL,
    status TEXT NOT NULL, model_fingerprint TEXT, usage TEXT, created_at TEXT NOT NULL, finished_at TEXT
  )`
    }
  ]);
  await db.query(
    "UPDATE session_meeting_calls SET status='interrupted', finished_at=? WHERE status='running'",
    [new Date().toISOString()]
  );
  for (const row of (await db.query('SELECT session_id,body FROM session_meetings', [])).rows) {
    const record = JSON.parse(String(row['body'])) as SessionMeeting;
    if (record.status === 'recording') record.status = 'interrupted';
    if (record.analysis === 'running' && !record.task) {
      record.analysis = 'failed';
      record.error = '上次整理被中断，可以重新整理。';
    }
    await db.query('UPDATE session_meetings SET body=? WHERE session_id=?', [
      JSON.stringify(record),
      String(row['session_id'])
    ]);
  }
  const store: MeetingStore = {
    coordinate: (id, action) => db.coordinate(`meeting:${id}`, () => action(store)),
    async read(id) {
      const row = (
        await db.query('SELECT account_id,body FROM session_meetings WHERE session_id=?', [id])
      ).rows[0];
      return row
        ? {
            accountId: String(row['account_id']),
            meeting: publicMeeting(JSON.parse(String(row['body'])))
          }
        : null;
    },
    async save(accountId, record, delivery) {
      await db.query(
        "INSERT INTO session_meetings(session_id,account_id,body) VALUES(?,?,?) ON CONFLICT(session_id) DO UPDATE SET body=CASE WHEN json_type(excluded.body,'$._researchDelivery') IS NOT NULL THEN excluded.body ELSE json_set(excluded.body,'$._researchDelivery',json_extract(session_meetings.body,'$._researchDelivery')) END WHERE session_meetings.account_id=excluded.account_id",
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
      const rows = await db.query(
        "SELECT body FROM session_meetings WHERE account_id=? AND (? IS NULL OR session_id<?) AND json_extract(body,'$.research.enabled')=1 ORDER BY session_id DESC LIMIT ?",
        [accountId, after ?? null, after ?? null, limit]
      );
      return rows.rows.map((row) => publicMeeting(JSON.parse(String(row['body']))));
    },
    async pendingResearch(now, limit) {
      const rows = await db.query(
        `SELECT session_id FROM session_meetings
        WHERE json_extract(body,'$.research.enabled')=1 AND json_extract(body,'$.finalized')=1
          AND json_extract(body,'$.status')='ended' AND json_array_length(body,'$.digest.questions')>0
          AND json_extract(body,'$._researchDelivery.nextAttemptAt')<=?
          AND (json_extract(body,'$.research.task.inputId') IS NULL
            OR json_extract(body,'$.research.task.basis.revision')!=json_extract(body,'$.revision')
            OR json_extract(body,'$.research.task.basis.epoch')!=json_extract(body,'$.research.epoch'))
        ORDER BY json_extract(body,'$._researchDelivery.nextAttemptAt'),session_id LIMIT ?`,
        [now, limit]
      );
      return rows.rows.map((row) => String(row['session_id']));
    },
    async delivery(id) {
      const row = (
        await db.query(
          "SELECT json_extract(body,'$._researchDelivery') AS delivery FROM session_meetings WHERE session_id=?",
          [id]
        )
      ).rows[0];
      return row?.['delivery']
        ? (JSON.parse(String(row['delivery'])) as MeetingResearchDelivery)
        : null;
    },
    async saveDelivery(id, delivery) {
      await db.query(
        "UPDATE session_meetings SET body=json_set(body,'$._researchDelivery',json(?)) WHERE session_id=?",
        [JSON.stringify(delivery), id]
      );
    }
  };
  return store;
}
