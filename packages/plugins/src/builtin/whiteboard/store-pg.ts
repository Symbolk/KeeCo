import type { Pool } from 'pg';
import { pgExecutor } from '@keeco/storage';
import { entityId, type Whiteboard } from './model.js';
import { serializeWhiteboard } from './store-body.js';
import type { WhiteboardStore } from './store.js';

/** Web account storage for the original whiteboard domain. The host owns
 * migration and authorization; every query inherits its original transaction. */
export function createPgWhiteboardStore(pool: Pool): WhiteboardStore {
  return {
    async read(id) {
      if (!entityId.safeParse(id).success) return null;
      const result = await pgExecutor(pool).query<{ body: Whiteboard }>(
        'SELECT body FROM whiteboards WHERE id=$1',
        [id]
      );
      return result.rows[0]?.body ?? null;
    },
    async list(ownerId, options) {
      const before = options?.before;
      const result = await pgExecutor(pool).query<{ id: string; title: string; updated_at: Date }>(
        `SELECT id,title,updated_at FROM whiteboards WHERE account_id=$1${before ? ' AND (updated_at,id)<($2,$3)' : ''} ORDER BY updated_at DESC,id DESC${options ? ` LIMIT $${before ? 4 : 2}` : ''}`,
        [
          ownerId,
          ...(before ? [before.updatedAt, before.id] : []),
          ...(options ? [options.limit] : [])
        ]
      );
      return result.rows.map((row) => ({
        id: row.id,
        title: row.title,
        updatedAt: row.updated_at.toISOString()
      }));
    },
    async save(board, previous) {
      const body = serializeWhiteboard(board);
      const result =
        previous === null
          ? await pgExecutor(pool).query(
              'INSERT INTO whiteboards(id,account_id,title,version,updated_at,body) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING',
              [board.id, board.ownerId, board.title, board.version, board.updatedAt, body]
            )
          : await pgExecutor(pool).query(
              'UPDATE whiteboards SET title=$1,version=$2,updated_at=$3,body=$4 WHERE id=$5 AND account_id=$6 AND version=$7',
              [board.title, board.version, board.updatedAt, body, board.id, board.ownerId, previous]
            );
      return result.rowCount === 1;
    }
  };
}
