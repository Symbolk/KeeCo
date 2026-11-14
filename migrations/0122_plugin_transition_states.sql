-- A plugin may be reported active only after its resource owner confirms activation.
-- Interrupted transitions stay visibly incomplete and require explicit recovery.
ALTER TABLE plugin_installations DROP CONSTRAINT plugin_installations_observed_state_check;
ALTER TABLE plugin_installations ADD CONSTRAINT plugin_installations_observed_state_check
  CHECK (observed_state IN (
    'installed_disabled', 'activating', 'active', 'partially_active', 'releasing', 'failed', 'tombstoned'
  ));
