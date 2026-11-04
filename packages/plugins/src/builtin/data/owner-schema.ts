import type { SqliteDatabase } from '@keeco/storage';

export async function initializeDataChunkSchema(db: SqliteDatabase) {
  await db.migrate('data-chunk-index', 1, [
    {
      sql: 'CREATE TABLE data_chunk_vectors(account_id TEXT NOT NULL,generation_id TEXT NOT NULL REFERENCES data_generations(id) ON DELETE CASCADE,profile TEXT NOT NULL,chunk_offset INTEGER NOT NULL,digest TEXT NOT NULL,vector TEXT NOT NULL,PRIMARY KEY(account_id,generation_id,profile,chunk_offset))'
    },
    { sql: 'CREATE INDEX data_chunk_reuse ON data_chunk_vectors(account_id,profile,digest)' }
  ]);
}
