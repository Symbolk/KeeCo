import type { SqliteDatabase } from '@keeco/storage/local';
import type { ModelGraphStore } from './model-graph-store.js';
export class SqliteModelGraphStore implements ModelGraphStore {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('model-protocol-graphs', 1, [
      {
        sql: `CREATE TABLE model_protocol_graphs (
      model_id TEXT PRIMARY KEY REFERENCES model_catalog_entries(id),
      graph TEXT NOT NULL CHECK(json_valid(graph))
    )`
      }
    ]);
    return new SqliteModelGraphStore(db);
  }
  async get(tenantId: string, modelId: string) {
    const row = (
      await this.db.query(
        `SELECT g.graph FROM model_catalog_entries m LEFT JOIN model_protocol_graphs g ON g.model_id=m.id
      WHERE m.id=? AND m.tenant_id=? AND m.entity='model' AND m.deleted=0`,
        [modelId, tenantId]
      )
    ).rows[0];
    return row ? { graph: row.graph === null ? null : JSON.parse(String(row.graph)) } : null;
  }
  async set(tenantId: string, modelId: string, graph: unknown, actorUserId: string) {
    const encoded = JSON.stringify(graph);
    const result = await this.db.transaction([
      {
        sql: `INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at)
        SELECT m.tenant_id,?,'model.routing.update','model',m.id,json_object('before',json(g.graph),'after',json(?)),?
        FROM model_catalog_entries m LEFT JOIN model_protocol_graphs g ON g.model_id=m.id
        WHERE m.id=? AND m.tenant_id=? AND m.entity='model' AND m.owner_user_id IS NULL AND m.deleted=0`,
        params: [actorUserId, encoded, new Date().toISOString(), modelId, tenantId]
      },
      {
        sql: `INSERT INTO model_protocol_graphs(model_id,graph)
      SELECT id,? FROM model_catalog_entries WHERE id=? AND tenant_id=? AND entity='model' AND owner_user_id IS NULL AND deleted=0
      ON CONFLICT(model_id) DO UPDATE SET graph=excluded.graph`,
        params: [encoded, modelId, tenantId]
      }
    ]);
    return Boolean(result[1]?.changes);
  }
}
