DROP TRIGGER companion_execution_policy_changed ON companion_settings;
DROP FUNCTION companion_execution_policy_changed();
ALTER TABLE companion_settings DROP COLUMN execution_revision;
