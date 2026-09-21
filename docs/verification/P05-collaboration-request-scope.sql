-- P05 SQL draft for P00. Next number after 0005_identity (do not apply by
-- editing 0001—0005). Scopes request-key uniqueness to one collaboration so
-- the same client requestKey can be reused in another collaboration. Digest
-- mismatch (prompt / Agent set / scope) remains a conflict inside one
-- collaboration. No backfill: the previous unique key made cross-collaboration
-- duplicates impossible.
ALTER TABLE collaboration_runs
  DROP CONSTRAINT IF EXISTS collaboration_runs_request;
ALTER TABLE collaboration_runs
  ADD CONSTRAINT collaboration_runs_request
  UNIQUE (tenant_id, workspace_id, collaboration_id, request_key);
