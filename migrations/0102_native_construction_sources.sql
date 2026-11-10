-- A content-addressed candidate can be produced by multiple construction
-- requests. Each run retains its own input/source provenance; old rows stay
-- unchanged and the (tenant_id, run_id) primary key remains authoritative.
ALTER TABLE agent_candidate_sources
  DROP CONSTRAINT agent_candidate_sources_candidate_id_key;
CREATE INDEX agent_candidate_sources_candidate_idx ON agent_candidate_sources(candidate_id);
