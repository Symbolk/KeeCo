-- Keep the tenant-wide source intact for recovery. Only a graph explicitly
-- naming a live managed catalog row in the same tenant can be attributed.
ALTER TABLE models ADD COLUMN protocol_route_graph jsonb;

UPDATE models AS m
   SET protocol_route_graph = legacy.graph
  FROM protocol_route_graphs AS legacy
 WHERE m.tenant_id = legacy.tenant_id
   AND m.owner_user_id IS NULL
   AND NOT m.deleted
   AND m.id = legacy.graph->>'modelId'
   AND jsonb_typeof(legacy.graph->'modelId') = 'string'
   AND jsonb_typeof(legacy.graph->'protocols') = 'array'
   AND jsonb_typeof(legacy.graph->'edges') = 'array';
