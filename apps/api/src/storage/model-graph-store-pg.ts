import { PgProtocolRouteGraphReader } from '@keeco/model-gateway';
import type { ModelGraphStore } from './model-graph-store.js';
export class PgModelGraphStore extends PgProtocolRouteGraphReader implements ModelGraphStore {
  async set(tenantId: string, modelId: string, graph: unknown, actorUserId: string) {
    return Boolean(
      (
        await this.pool.query(
          `WITH previous AS MATERIALIZED (
            SELECT id,protocol_route_graph FROM models WHERE id=$1 AND tenant_id=$2 AND owner_user_id IS NULL AND NOT deleted FOR UPDATE
          ), updated AS (
            UPDATE models SET protocol_route_graph=$3::jsonb WHERE id IN (SELECT id FROM previous) RETURNING id
          ) INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at)
            SELECT $2,$4,'model.routing.update','model',updated.id,
              jsonb_build_object('before',previous.protocol_route_graph,'after',$3::jsonb),now()
            FROM updated JOIN previous USING(id)`,
          [modelId, tenantId, JSON.stringify(graph), actorUserId]
        )
      ).rowCount
    );
  }
}
