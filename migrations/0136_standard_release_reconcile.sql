-- Find durable standard plugin releases left in progress across API restarts.
CREATE INDEX plugin_standard_controls_releasing
  ON plugin_standard_controls (tenant_id, id)
  WHERE record->>'phase' = 'releasing';
