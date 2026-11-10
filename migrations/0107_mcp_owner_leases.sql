-- Durable MCP owner leases. Existing live rows predate the lease protocol and
-- receive NULL: absence is not evidence that their process released IO, so
-- they continue to require an explicit owner receipt or operator recovery.
UPDATE mcp_installed_bindings
SET facts = jsonb_set(facts, '{ownerLeaseUntil}', 'null'::jsonb, true)
WHERE NOT (facts ? 'ownerLeaseUntil');

ALTER TABLE mcp_installed_bindings
  DROP CONSTRAINT mcp_installed_binding_required;

ALTER TABLE mcp_installed_bindings
  ADD CONSTRAINT mcp_installed_binding_required CHECK (
    (facts ?& ARRAY['id','tenantId','acquisitionKey','fingerprint','context','ownerId',
      'ownerLeaseUntil','packageKey','approvalId','approvalRevision','state','tools','failure',
      'createdAt','updatedAt']) IS TRUE
  ),
  ADD CONSTRAINT mcp_installed_binding_owner_lease CHECK (
    (jsonb_typeof(facts->'ownerLeaseUntil') = 'null' OR
      (jsonb_typeof(facts->'ownerLeaseUntil') = 'string' AND
       facts->>'ownerLeaseUntil' ~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$')) IS TRUE
  );

CREATE INDEX mcp_installed_bindings_recoverable
  ON mcp_installed_bindings (tenant_id, (facts->>'ownerLeaseUntil'))
  WHERE facts->>'state' IN ('preparing','ready')
    AND jsonb_typeof(facts->'ownerLeaseUntil') = 'string';
