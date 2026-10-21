import type { SqliteDatabase } from '@keeco/storage';
import {
  emptyStandardState,
  StandardPluginError,
  type StandardPluginStore,
  type StandardState
} from './standard-types.js';

/** Personal-local adapter. The database's OS lock excludes other processes;
 * all service instances share its coordination locks. Owner IO never holds a SQL transaction. */
export class SqliteStandardPluginStore implements StandardPluginStore {
  readonly standardDurability = 'sqlite' as const;
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('standard-plugins', 1, [
      {
        sql: 'CREATE TABLE standard_plugin_state(tenant_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL)'
      }
    ]);
    return new SqliteStandardPluginStore(db);
  }
  async transactStandard<T>(tenantId: string, mutate: (state: StandardState) => T): Promise<T> {
    return this.db.coordinate(`standard-state:${tenantId}`, async () => {
      const row = (
        await this.db.query('SELECT revision,state FROM standard_plugin_state WHERE tenant_id=?', [
          tenantId
        ])
      ).rows[0];
      const state: StandardState = row ? JSON.parse(String(row.state)) : emptyStandardState();
      const result = structuredClone(mutate(state));
      for (const values of Object.values(state)) {
        if (values.some((value: { tenantId: string }) => value.tenantId !== tenantId))
          throw new StandardPluginError('conflict', 'Cross-partition standard state');
      }
      for (const field of ['packages', 'installations', 'imports', 'audits'] as const) {
        if (new Set(state[field].map((r) => r.id)).size !== state[field].length)
          throw new StandardPluginError('conflict', 'Duplicate standard identity');
      }
      for (const field of ['installations', 'imports'] as const) {
        if (new Set(state[field].map((r) => r.idempotencyKey)).size !== state[field].length)
          throw new StandardPluginError('conflict', 'Duplicate idempotency key');
      }
      await this.db.transaction([
        row
          ? {
              sql: 'UPDATE standard_plugin_state SET revision=revision+1,state=? WHERE tenant_id=? AND revision=? RETURNING revision',
              params: [JSON.stringify(state), tenantId, Number(row.revision)],
              expectRows: 1
            }
          : {
              sql: 'INSERT INTO standard_plugin_state VALUES(?,1,?)',
              params: [tenantId, JSON.stringify(state)]
            }
      ]);
      return result;
    });
  }
  withStandardTransitionLock<T>(
    tenantId: string,
    installationId: string,
    run: () => Promise<T>
  ): Promise<T> {
    return this.db.coordinate(`standard-transition:${tenantId}:${installationId}`, run);
  }
  async pendingStandardTransitions(
    limit: number,
    after?: { tenantId: string; installationId: string }
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new RangeError('Invalid transition scan limit');
    const query = `SELECT s.tenant_id AS tenantId,json_extract(c.value,'$.installationId') AS installationId
      FROM standard_plugin_state s,json_each(s.state,'$.controls') c
      WHERE json_extract(c.value,'$.phase') IN ('activating','activation_failed','releasing')`;
    const read = (cursor?: typeof after) =>
      this.db.query(
        query +
          (cursor
            ? ` AND (s.tenant_id>? OR (s.tenant_id=? AND json_extract(c.value,'$.installationId')>?))`
            : '') +
          ' ORDER BY tenantId,installationId LIMIT ?',
        cursor ? [cursor.tenantId, cursor.tenantId, cursor.installationId, limit] : [limit]
      );
    let rows = (await read(after)).rows;
    if (after && !rows.length) rows = (await read()).rows;
    return rows.map((r) => ({
      tenantId: String(r.tenantId),
      installationId: String(r.installationId)
    }));
  }
}
