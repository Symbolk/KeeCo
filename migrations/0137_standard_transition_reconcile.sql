-- Extend restart recovery scan to interrupted activations and failed acquisitions.
CREATE INDEX plugin_standard_controls_transition
  ON plugin_standard_controls (tenant_id, id)
  WHERE record->>'phase' IN ('activating', 'activation_failed', 'releasing');
DROP INDEX plugin_standard_controls_releasing;
