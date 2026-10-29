import { z } from 'zod';
import type { SqliteDatabase } from '@keeco/storage';

export const dataSettingsSchema = z.strictObject({
  embeddingModelId: z.string().uuid().nullable().default(null),
  revision: z.number().int().min(0).default(0)
});
export type DataSettings = z.infer<typeof dataSettingsSchema>;

/** Account-owned defaults. Execution bindings capture a copy at admission. */
export class DataSettingsStore {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('data-settings', 1, [
      {
        sql: 'CREATE TABLE data_settings(account_id TEXT PRIMARY KEY,embedding_model_id TEXT,revision INTEGER NOT NULL)'
      }
    ]);
    return new DataSettingsStore(db);
  }
  async read(accountId: string): Promise<DataSettings> {
    const row = (
      await this.db.query(
        'SELECT embedding_model_id,revision FROM data_settings WHERE account_id=?',
        [accountId]
      )
    ).rows[0];
    return {
      embeddingModelId: row?.embedding_model_id ? String(row.embedding_model_id) : null,
      revision: Number(row?.revision ?? 0)
    };
  }
  async save(accountId: string, raw: unknown) {
    const value = dataSettingsSchema.parse(raw);
    return this.db.coordinate(`data-settings:${accountId}`, async () => {
      if ((await this.read(accountId)).revision !== value.revision)
        throw new Error('data_settings_conflict');
      await this.db.transaction([
        {
          sql: 'INSERT INTO data_settings VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET embedding_model_id=excluded.embedding_model_id,revision=excluded.revision WHERE data_settings.revision=? RETURNING revision',
          params: [accountId, value.embeddingModelId, value.revision + 1, value.revision],
          expectRows: 1
        }
      ]);
      return this.read(accountId);
    });
  }
}
