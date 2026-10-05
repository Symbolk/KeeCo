-- Proof consumption reads one exact server evaluation, not all historical
-- candidate reports. No historical decision or evidence is upgraded or edited.
CREATE INDEX agent_evidence_evaluation
  ON agent_evidence(tenant_id, candidate_id, environment_fingerprint);
