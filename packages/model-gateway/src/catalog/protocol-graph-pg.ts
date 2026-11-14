import type { Pool } from 'pg';
import type { ProtocolRouteGraphReader } from '../protocol-routing.js';

/** Borrows the selected business database; shared by API and execution workers. */
export class PgProtocolRouteGraphReader implements ProtocolRouteGraphReader {
  constructor(protected readonly pool: Pool) {}
  async get(tenantId: string, modelId: string): Promise<{ graph: unknown } | null> {
    return (
      (
        await this.pool.query<{ graph: unknown }>(
          'SELECT protocol_route_graph AS graph FROM models WHERE id=$1 AND tenant_id=$2 AND NOT deleted',
          [modelId, tenantId]
        )
      ).rows[0] ?? null
    );
  }
}
