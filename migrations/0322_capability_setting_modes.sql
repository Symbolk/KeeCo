-- Preserve CAS revisions and audit history when restoring per-call confirmation.
ALTER TABLE account_capability_settings ADD COLUMN mode text CHECK(mode IN ('ask','allow','deny'));
ALTER TABLE account_capability_setting_events ADD COLUMN mode text CHECK(mode IN ('ask','allow','deny'));
UPDATE account_capability_settings SET mode=CASE WHEN enabled THEN 'allow' ELSE 'deny' END;
UPDATE account_capability_setting_events SET mode=CASE WHEN enabled THEN 'allow' ELSE 'deny' END;
