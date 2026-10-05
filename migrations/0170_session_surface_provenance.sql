-- Historical surfaces have unknown provenance; restricted history grants
-- cannot read them until an authorized producer publishes a new surface.
ALTER TABLE session_surfaces ADD COLUMN IF NOT EXISTS source_input_seq bigint
  CHECK (source_input_seq >= 0);
ALTER TABLE session_surfaces ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'members'
  CHECK (audience IN ('members','editors','owner'));
CREATE INDEX IF NOT EXISTS surface_action_pending_recovery_idx
  ON surface_action_executions (executed_at) WHERE outcome='pending';
ALTER TABLE surface_action_executions ADD COLUMN IF NOT EXISTS projected_at timestamptz;
CREATE INDEX IF NOT EXISTS surface_action_unprojected_idx
  ON surface_action_executions (executed_at) WHERE projected_at IS NULL;
