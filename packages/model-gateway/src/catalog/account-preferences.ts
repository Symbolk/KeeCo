import type { Pool } from 'pg';
import type { CatalogSqlDatabase } from './sqlite.js';

/**
 * Account-claim preference port (A03 → A02/A01 `AccountClaimExecutor`).
 *
 * A claim moves only the references A03 owns. A personal default-model
 * preference is ACCOUNT-keyed, so it moves with the account and never through
 * `(tenant,user)` again: the claim executor already holds the authoritative
 * account ids resolved by the identity authority, and this port reads and
 * writes that row directly. It deliberately exposes no resolver of its own —
 * re-resolving identity here would reintroduce the exact ambiguity a claim is
 * meant to settle.
 *
 * The interface is a structural mirror of the sessions service
 * `ClaimPreferencePort` (zero import): the catalog must not depend on a
 * plugin package, and the executor only needs the two methods.
 */
export interface ClaimPreferenceFact {
  readonly defaultModelId: string | null;
  readonly defaultModelName: string | null;
}

export interface ClaimPreferencePort {
  read(accountId: string): Promise<ClaimPreferenceFact | null>;
  /** Moves the source row only when the target has none; false otherwise. */
  move(fromAccountId: string, toAccountId: string): Promise<boolean>;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : String(value ?? ''));
const nullableText = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

/**
 * Desktop-lite preferences over the catalog's SQLite table. `move` is one
 * transaction of two statements: the copy is inserted only when the target
 * has no row, and the source is deleted only when that copy was inserted
 * (`changes()` is the previous statement's row count on the same owner
 * connection — the batch runs inside `BEGIN IMMEDIATE`). A target row that
 * already exists is never overwritten and the source stays as evidence.
 */
export class SqliteClaimPreferencePort implements ClaimPreferencePort {
  constructor(private readonly database: CatalogSqlDatabase) {}

  async read(accountId: string): Promise<ClaimPreferenceFact | null> {
    const result = await this.database.query(
      `SELECT default_model_id,default_model_name
         FROM model_catalog_account_preferences WHERE account_id=?`,
      [accountId]
    );
    const row = result.rows[0];
    return row
      ? {
          defaultModelId: text(row['default_model_id']),
          defaultModelName: nullableText(row['default_model_name'])
        }
      : null;
  }

  async move(fromAccountId: string, toAccountId: string): Promise<boolean> {
    if (fromAccountId === toAccountId) return false;
    const results = await this.database.transaction([
      {
        sql: `INSERT INTO model_catalog_account_preferences
                (account_id,default_model_id,default_model_name,updated_at)
              SELECT ?,default_model_id,default_model_name,updated_at
                FROM model_catalog_account_preferences
               WHERE account_id=?
                 AND NOT EXISTS (
                   SELECT 1 FROM model_catalog_account_preferences WHERE account_id=?)`,
        params: [toAccountId, fromAccountId, toAccountId]
      },
      {
        sql: `DELETE FROM model_catalog_account_preferences
               WHERE account_id=? AND changes()>0`,
        params: [fromAccountId]
      }
    ]);
    return (results[0]?.changes ?? 0) === 1;
  }
}

/**
 * Cloud preferences over `account_model_preferences` (0254). One explicit
 * transaction: insert-if-target-empty, then delete the source only when the
 * insert produced a row. `ON CONFLICT DO NOTHING` keeps a concurrent claim
 * from failing the transaction; that claim then reports `false` and leaves
 * the source row for its own reconciler.
 */
export class PgClaimPreferencePort implements ClaimPreferencePort {
  constructor(private readonly pool: Pool) {}

  async read(accountId: string): Promise<ClaimPreferenceFact | null> {
    const result = await this.pool.query(
      `SELECT default_model_id,default_model_name
         FROM account_model_preferences WHERE account_id=$1`,
      [accountId]
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row
      ? {
          defaultModelId: text(row['default_model_id']),
          defaultModelName: nullableText(row['default_model_name'])
        }
      : null;
  }

  async move(fromAccountId: string, toAccountId: string): Promise<boolean> {
    if (fromAccountId === toAccountId) return false;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO account_model_preferences
           (account_id,default_model_id,default_model_name,updated_at)
         SELECT $2,p.default_model_id,p.default_model_name,p.updated_at
           FROM account_model_preferences p
          WHERE p.account_id=$1
            AND NOT EXISTS (
              SELECT 1 FROM account_model_preferences t WHERE t.account_id=$2)
         ON CONFLICT (account_id) DO NOTHING`,
        [fromAccountId, toAccountId]
      );
      if (inserted.rowCount === 1)
        await client.query('DELETE FROM account_model_preferences WHERE account_id=$1', [
          fromAccountId
        ]);
      await client.query('COMMIT');
      return inserted.rowCount === 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
