-- 0222: Agent debug snapshot capability evidence (agent-development plan T2).
--
-- A debug snapshot that carries plugin bindings must seal the exact provider
-- resolutions it was created with, the same way a candidate seals
-- plugin_resolutions rows. Snapshots are not candidates, so the sealed wire
-- records live on the snapshot itself and are digest-verified on decode.
-- Default '[]' keeps every historical snapshot readable: they were minted
-- with plugin bindings rejected, so no unknown data is guessed into grants
-- (the debug authority refuses plugin-backed execution for those rows).

ALTER TABLE agent_authoring_snapshots
  ADD COLUMN IF NOT EXISTS capability_resolutions jsonb NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS agent_authoring_snapshots_capability_idx
  ON agent_authoring_snapshots (tenant_id, agent_id)
  WHERE capability_resolutions <> '[]'::jsonb;
