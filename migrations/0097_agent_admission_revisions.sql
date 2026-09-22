-- A content digest describes behavior, not the authority to publish it. A new
-- approval of the same candidate needs its own immutable revision provenance;
-- it must never revive a revision bound to a revoked decision.
ALTER TABLE agent_revisions
  DROP CONSTRAINT agent_revisions_tenant_id_agent_id_revision_digest_key;

CREATE UNIQUE INDEX agent_authoring_revisions_digest
  ON agent_revisions (tenant_id, agent_id, revision_digest)
  WHERE decision_id IS NULL;

CREATE UNIQUE INDEX agent_admission_revision_decision
  ON agent_revisions (tenant_id, decision_id)
  WHERE decision_id IS NOT NULL;

-- Existing rows, references and digests are preserved. Invalid historical
-- duplicate decision provenance fails migration instead of guessing a winner.
