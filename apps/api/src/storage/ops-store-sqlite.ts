import type { SqliteDatabase } from '@keeco/storage/local';
import { OpsStoreUnavailable, type OpsAction, type OpsStore } from './ops-store.js';
export class SqliteOpsStore implements OpsStore {
  private constructor(private readonly database: SqliteDatabase) {}
  static async open(database: SqliteDatabase) {
    await database.migrate('operations-audit', 1, [
      {
        sql: 'CREATE TABLE ops_audit_trail(id TEXT PRIMARY KEY,action TEXT NOT NULL,resource_id TEXT NOT NULL,actor_id TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL)'
      }
    ]);
    return new SqliteOpsStore(database);
  }
  async runs() {
    try {
      return (
        await this.database.query(
          'SELECT id,status,created_at,updated_at FROM agent_runs ORDER BY updated_at DESC LIMIT 20'
        )
      ).rows.map((row) => ({
        id: String(row.id),
        status: String(row.status),
        created_at: String(row.created_at),
        updated_at: String(row.updated_at)
      }));
    } catch {
      throw new OpsStoreUnavailable();
    }
  }
  async auditTrail() {
    try {
      return (
        await this.database.query('SELECT * FROM ops_audit_trail ORDER BY created_at DESC LIMIT 50')
      ).rows.map((row) => ({
        id: String(row.id),
        action: String(row.action),
        resourceId: String(row.resource_id),
        actorId: String(row.actor_id),
        note: String(row.note),
        createdAt: new Date(String(row.created_at)).toISOString()
      }));
    } catch {
      throw new OpsStoreUnavailable();
    }
  }
  async recordAction(input: OpsAction) {
    try {
      await this.database.transaction([
        {
          sql: 'INSERT INTO ops_audit_trail(id,action,resource_id,actor_id,note,created_at) VALUES(?,?,?,?,?,?)',
          params: [
            input.id,
            input.action,
            input.resourceId,
            input.actorId,
            input.note,
            new Date().toISOString()
          ],
          expectRows: 1
        }
      ]);
    } catch {
      throw new OpsStoreUnavailable();
    }
  }
}
