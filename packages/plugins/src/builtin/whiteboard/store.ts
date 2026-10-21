import type { SqliteDatabase } from '@keeco/storage/local';
import type { Whiteboard } from './model.js';

export interface WhiteboardStore {
  read(id: string): Promise<Whiteboard | null>;
  list(accountId: string): Promise<{ id: string; title: string; updatedAt: string }[]>;
  save(board: Whiteboard, previousVersion: number | null): Promise<boolean>;
}
export async function createSqliteWhiteboardStore(db: SqliteDatabase): Promise<WhiteboardStore> {
  await db.migrate('whiteboards', 1, [
    {
      sql: `CREATE TABLE whiteboards (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES identity_accounts(id), title TEXT NOT NULL,
    version INTEGER NOT NULL, updated_at TEXT NOT NULL, body TEXT NOT NULL)`
    },
    { sql: 'CREATE INDEX whiteboards_owner ON whiteboards(account_id,updated_at)' }
  ]);
  return {
    async read(id) {
      const row = (await db.query('SELECT body FROM whiteboards WHERE id=?', [id])).rows[0];
      return row ? (JSON.parse(String(row['body'])) as Whiteboard) : null;
    },
    async list(accountId) {
      return (
        await db.query(
          'SELECT id,title,updated_at FROM whiteboards WHERE account_id=? ORDER BY updated_at DESC LIMIT 200',
          [accountId]
        )
      ).rows.map((row) => ({
        id: String(row['id']),
        title: String(row['title']),
        updatedAt: String(row['updated_at'])
      }));
    },
    async save(board, previous) {
      const body = JSON.stringify(board);
      if (Buffer.byteLength(body) > 12_000_000)
        throw Object.assign(new Error('白板容量已达上限，请先导出或拆分白板。'), {
          statusCode: 413
        });
      const result =
        previous === null
          ? await db.query(
              'INSERT INTO whiteboards(id,account_id,title,version,updated_at,body) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
              [board.id, board.accountId, board.title, board.version, board.updatedAt, body]
            )
          : await db.query(
              'UPDATE whiteboards SET title=?,version=?,updated_at=?,body=? WHERE id=? AND account_id=? AND version=?',
              [
                board.title,
                board.version,
                board.updatedAt,
                body,
                board.id,
                board.accountId,
                previous
              ]
            );
      return result.changes === 1;
    }
  };
}
