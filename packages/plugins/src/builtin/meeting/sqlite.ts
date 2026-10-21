import type { SqliteDatabase } from '@keeco/storage/local';
import type { SessionMeeting } from '@keeco/contracts';
import type { MeetingStore } from './store.js';

export async function createSqliteMeetingStore(db: SqliteDatabase): Promise<MeetingStore> {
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
    if (record.analysis === 'running') {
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
            meeting: JSON.parse(String(row['body'])) as SessionMeeting
          }
        : null;
    },
    async save(accountId, record) {
      await db.query(
        'INSERT INTO session_meetings(session_id,account_id,body) VALUES(?,?,?) ON CONFLICT(session_id) DO UPDATE SET body=excluded.body WHERE session_meetings.account_id=excluded.account_id',
        [record.sessionId, accountId, JSON.stringify(record)]
      );
    },
    async startCall(call) {
      await db.query(
        'INSERT INTO session_meeting_calls(id,session_id,account_id,model_id,through_position,final,status,created_at) VALUES(?,?,?,?,?,?,?,?)',
        [
          call.id,
          call.sessionId,
          call.accountId,
          call.modelId,
          call.through,
          call.final ? 1 : 0,
          'running',
          new Date().toISOString()
        ]
      );
    },
    async finishCall(id, status, fingerprint, usage) {
      return (
        (
          await db.query(
            "UPDATE session_meeting_calls SET status=?,model_fingerprint=?,usage=?,finished_at=? WHERE id=? AND status='running'",
            [
              status,
              fingerprint ?? null,
              usage === undefined ? null : JSON.stringify(usage),
              new Date().toISOString(),
              id
            ]
          )
        ).changes > 0
      );
    },
    async hasRunningCall(id) {
      return (
        (
          await db.query(
            "SELECT id FROM session_meeting_calls WHERE session_id=? AND status='running'",
            [id]
          )
        ).rows.length > 0
      );
    }
  };
  return store;
}
