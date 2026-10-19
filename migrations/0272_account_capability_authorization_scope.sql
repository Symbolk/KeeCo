-- Old availability switches were not permission grants. Keep their audit history,
-- but require an explicit scope before interpreting a switch as authorization.
ALTER TABLE account_capability_settings ADD COLUMN authorization_scope jsonb;
ALTER TABLE account_capability_setting_events ADD COLUMN authorization_scope jsonb;
