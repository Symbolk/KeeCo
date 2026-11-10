import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import {
  replyFeedbackSchema,
  type ReplyFeedbackInput,
  type ReplyFeedbackView
} from '@keeco/contracts';
import type { SqliteDatabase } from '@keeco/storage';

export const REPLY_FEEDBACK_SOURCE = 'session-reply-feedback/v1';
type ReplyReference = { tenantId: string; userId: string; sessionId: string; itemId: string };
const referenceKey = (value: ReplyReference) => JSON.stringify([value.sessionId, value.itemId]);
interface FeedbackRow {
  id: string;
  description: string;
  updatedAt: Date | string;
}
const viewOf = (row: FeedbackRow): ReplyFeedbackView => ({
  ...replyFeedbackSchema.parse(JSON.parse(row.description)),
  id: row.id,
  updatedAt: new Date(row.updatedAt).toISOString()
});
export interface ReplyFeedbackStore {
  read(reference: ReplyReference): Promise<ReplyFeedbackView | null>;
  save(reference: ReplyReference, input: ReplyFeedbackInput): Promise<ReplyFeedbackView>;
}

export class PgReplyFeedbackStore implements ReplyFeedbackStore {
  constructor(private readonly pool: Pool) {}
  async read(value: ReplyReference) {
    const table = await feedbackTable(this.pool);
    const result = await this.pool.query<FeedbackRow>(
      `SELECT id, description, updated_at AS "updatedAt" FROM ${table} WHERE tenant_id=$1 AND user_id=$2 AND source=$3 AND title=$4 ORDER BY created_at DESC LIMIT 1`,
      [value.tenantId, value.userId, REPLY_FEEDBACK_SOURCE, referenceKey(value)]
    );
    return result.rows[0] ? viewOf(result.rows[0]) : null;
  }
  async save(value: ReplyReference, input: ReplyFeedbackInput) {
    const table = await feedbackTable(this.pool);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const key = [value.tenantId, value.userId, REPLY_FEEDBACK_SOURCE, referenceKey(value)];
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        JSON.stringify(key)
      ]);
      const existing = (
        await client.query<FeedbackRow>(
          `SELECT id, description, updated_at AS "updatedAt" FROM ${table} WHERE tenant_id=$1 AND user_id=$2 AND source=$3 AND title=$4 ORDER BY created_at DESC LIMIT 1`,
          key
        )
      ).rows[0];
      const description = JSON.stringify(input);
      const result = existing
        ? await client.query<FeedbackRow>(
            `UPDATE ${table} SET description=$2, category=$3, updated_at=now() WHERE id=$1 RETURNING id, description, updated_at AS "updatedAt"`,
            [existing.id, description, input.rating]
          )
        : await client.query<FeedbackRow>(
            `INSERT INTO ${table} (id, tenant_id, user_id, source, title, description, category) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, description, updated_at AS "updatedAt"`,
            [newEntityId(), ...key, description, input.rating]
          );
      await client.query('COMMIT');
      return viewOf(result.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

/** The same feedback owner and contract, stored only in the local data root. */
export class SqliteReplyFeedbackStore implements ReplyFeedbackStore {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('feedback-records', 1, [
      {
        sql: `CREATE TABLE feedback_records (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL,
      source TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
      category TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(tenant_id,user_id,source,title)
    )`
      }
    ]);
    return new SqliteReplyFeedbackStore(db);
  }
  async read(value: ReplyReference) {
    const row = (
      await this.db.query(
        'SELECT id,description,updated_at AS updatedAt FROM feedback_records WHERE tenant_id=? AND user_id=? AND source=? AND title=?',
        [value.tenantId, value.userId, REPLY_FEEDBACK_SOURCE, referenceKey(value)]
      )
    ).rows[0];
    return row
      ? viewOf({
          id: String(row.id),
          description: String(row.description),
          updatedAt: String(row.updatedAt)
        })
      : null;
  }
  async save(value: ReplyReference, input: ReplyFeedbackInput) {
    const now = new Date().toISOString();
    const row = (
      await this.db.query(
        `INSERT INTO feedback_records(id,tenant_id,user_id,source,title,description,category,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,user_id,source,title)
       DO UPDATE SET description=excluded.description,category=excluded.category,updated_at=excluded.updated_at
       RETURNING id,description,updated_at AS updatedAt`,
        [
          newEntityId(),
          value.tenantId,
          value.userId,
          REPLY_FEEDBACK_SOURCE,
          referenceKey(value),
          JSON.stringify(input),
          input.rating,
          now,
          now
        ]
      )
    ).rows[0]!;
    return viewOf({
      id: String(row.id),
      description: String(row.description),
      updatedAt: String(row.updatedAt)
    });
  }
}

/**
 * During the coordinated schema rename, current workspace code can run on
 * either schema generation. The only legacy table-name dependency lives here.
 * Resolve per operation so the cutover does not leave a stale cached relation.
 * Identifiers are a closed set; never interpolate caller-provided names.
 */
export async function feedbackTable(
  pool: Pool
): Promise<'feedback_records' | 'aaas_agent_requests'> {
  const result = await pool.query<{ current: string | null }>(
    "SELECT to_regclass('feedback_records')::text AS current"
  );
  return result.rows[0]?.current ? 'feedback_records' : 'aaas_agent_requests';
}
