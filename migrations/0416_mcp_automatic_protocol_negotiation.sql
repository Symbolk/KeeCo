-- Existing approvals retain their explicit protocol pins. New approvals may
-- select SDK negotiation; never rewrite an operator's persisted connection policy.
ALTER TABLE mcp_installed_approvals
  DROP CONSTRAINT mcp_installed_approval_types,
  ADD CONSTRAINT mcp_installed_approval_types CHECK (
    (jsonb_typeof(facts->'revision') = 'number' AND (facts->>'revision')::integer >= 1 AND
     jsonb_typeof(facts->'principal') = 'object' AND
     facts->'principal'->>'tenantId' = tenant_id AND
     jsonb_typeof(facts->'principal'->'workspaceId') = 'string' AND
     jsonb_typeof(facts->'principal'->'subjectId') = 'string' AND
     facts->'principal'->>'subjectKind' IN ('user','service') AND
     jsonb_typeof(facts->'addresses') = 'array' AND jsonb_typeof(facts->'tools') = 'array' AND
     jsonb_typeof(facts->'allowPrivateNetwork') = 'boolean' AND
     jsonb_typeof(facts->'artifactBytes') = 'number' AND
     jsonb_typeof(facts->'sealedHeaders') = 'string' AND
     facts->>'profile' IN ('auto','2026-07-28','2025-11-25','2025-06-18')) IS TRUE
  );
