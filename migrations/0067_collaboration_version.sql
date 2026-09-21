-- 0067: Collaboration version column for the legacy rename CAS contract
-- (P19 batch 24). The old frontend renames a collaboration with
-- { collaborationId, name, expectedVersion, expectedName? } and expects the
-- optimistic-concurrency guard to be enforced against a stored version, not
-- faked. Existing rows start at version 1 (every pre-column rename attempt
-- was a 503, so no client observed a version).

ALTER TABLE collaborations
  ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1;
