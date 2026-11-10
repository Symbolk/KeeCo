-- P05 collaboration: scope the outer-run idempotency unique constraint to the
-- collaboration. requestDigest already covers tenant/workspace/collaboration/
-- prompt/agent-set, and the service resolves duplicates by
-- (tenant_id, workspace_id, collaboration_id, request_key); the stored
-- constraint must match that scope so the same request key in a different
-- collaboration creates a new run instead of violating the old
-- (tenant_id, workspace_id, request_key) uniqueness.
ALTER TABLE collaboration_runs DROP CONSTRAINT collaboration_runs_request;
ALTER TABLE collaboration_runs
  ADD CONSTRAINT collaboration_runs_request
  UNIQUE (tenant_id, workspace_id, collaboration_id, request_key);
