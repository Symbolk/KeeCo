import type { Pool } from 'pg';
import type { ModelGraphStore } from './model-graph-store.js';
export class PgModelGraphStore implements ModelGraphStore {
  constructor(private readonly pool: Pool) {}
  async get(tenantId: string, modelId: string) {
    return (
      (
        await this.pool.query<{ graph: unknown }>(
          'SELECT protocol_route_graph AS graph FROM models WHERE id=$1 AND tenant_id=$2 AND NOT deleted',
          [modelId, tenantId]
        )
      ).rows[0] ?? null
    );
  }
  async set(tenantId: string, modelId: string, graph: unknown) {
    return Boolean(
      (
        await this.pool.query(
          'UPDATE models SET protocol_route_graph=$3::jsonb WHERE id=$1 AND tenant_id=$2 AND owner_user_id IS NULL AND NOT deleted',
          [modelId, tenantId, JSON.stringify(graph)]
        )
      ).rowCount
    );
  }
}
